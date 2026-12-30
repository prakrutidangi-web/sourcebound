"""Runs the app's own search SQL over a corpus, in the separate database sourcebound_eval."""

import hashlib
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import psycopg
from corpus import Corpus, Question, Span
from scoring import Words, find_words

from sourcebound_ai.chunking import chunk_text
from sourcebound_ai.config import Settings
from sourcebound_ai.embedding import FILES, Vectors, get_embedder, to_sql
from sourcebound_ai.fusion import reciprocal_rank_fusion
from sourcebound_ai.queue import Connection
from sourcebound_ai.search import CANDIDATES, KEYWORD_SQL, VECTOR_SQL

DATABASE = "sourcebound_eval"  # never the app's own data
MIGRATIONS = Path(__file__).parents[1] / "db" / "migrations"
CACHE = Path(__file__).parent / "data" / "cache"

KeywordSetting = tuple[str, int]  # ranking function, length normalisation
RANK_CALL = "ts_rank("


@dataclass(frozen=True)
class Ranking:
    """The first 50 chunk numbers, with ties in document order and then in reverse."""

    forward: list[int]
    reverse: list[int]
    top_score: float


@dataclass(frozen=True)
class Index:
    chunks: list[Span]
    keyword: dict[KeywordSetting, list[Ranking]]  # one ranking per question
    vector: list[Ranking]

    def fuse(
        self, setting: KeywordSetting, k: int, vector_weight: float, *, reverse: bool = False
    ) -> list[list[int]]:
        fused = []
        for keyword, vector in zip(self.keyword[setting], self.vector, strict=True):
            pair = (
                (keyword.reverse, vector.reverse) if reverse else (keyword.forward, vector.forward)
            )
            scored = reciprocal_rank_fusion(*pair, k=k, vector_weight=vector_weight)
            if reverse:
                scored.sort(key=lambda item: (-item[1], -item[0]))
            fused.append([number for number, _ in scored])
        return fused


def measure_words(documents: Sequence[str]) -> list[Words]:
    """Counts each word's tokens once. Our tokenizer never joins words across a space, so
    a passage has as many tokens as its words."""
    found = [find_words(text) for text in documents]
    unique = list(
        {
            text[start:end]
            for text, spans in zip(documents, found, strict=True)
            for start, end in spans
        }
    )
    counts = get_embedder().count_tokens(unique)
    tokens = {word: count - 2 for word, count in zip(unique, counts, strict=True)}
    measured = []
    for text, spans in zip(documents, found, strict=True):
        positions = np.array(spans)
        lengths = [tokens[text[start:end]] for start, end in spans]
        measured.append(
            Words(positions[:, 0], positions[:, 1], np.concatenate([[0], np.cumsum(lengths)]))
        )
    return measured


def connect() -> Connection:
    """An empty database with the app's real schema."""
    app = str(Settings().database_url)
    with psycopg.connect(app, dbname="postgres", autocommit=True) as conn:
        conn.execute(f"drop database if exists {DATABASE} with (force)")
        conn.execute(f"create database {DATABASE}")
    conn = psycopg.connect(app, dbname=DATABASE, autocommit=True)
    for path in sorted(MIGRATIONS.glob("*.sql")):
        conn.execute(path.read_bytes())
    return conn


def _embed(texts: list[str], name: str) -> Vectors:
    """Vectors are kept on disk, because making them is by far the slowest step."""
    digest = hashlib.sha256("\0".join([FILES["onnx_model.onnx"][1], *texts]).encode())
    path = CACHE / f"{name}-{digest.hexdigest()[:16]}.npy"
    if path.exists():
        cached: Vectors = np.load(path)
        return cached
    vectors = np.zeros((len(texts), 384), dtype=np.float32)
    for positions, batch in get_embedder().embed_passages(texts):
        vectors[positions] = batch
    CACHE.mkdir(parents=True, exist_ok=True)
    np.save(path, vectors)
    return vectors


def _ranking(rows: list[tuple[object, ...]]) -> Ranking:
    scored = [(int(str(number)), float(str(score))) for number, score in rows]
    forward = [number for number, _ in scored[:CANDIDATES]]
    reverse = sorted(scored, key=lambda item: (-item[1], -item[0]))[:CANDIDATES]
    return Ranking(forward, [number for number, _ in reverse], scored[0][1] if scored else 0.0)


def build(
    conn: Connection,
    corpus: Corpus,
    questions: Sequence[Question],
    max_tokens: int,
    overlap: float,
    keyword_settings: Sequence[KeywordSetting],
) -> Index:
    """Chunks, embeds and stores the corpus, then runs every search. Replaces what was there."""
    count = get_embedder().count_tokens
    spans, texts = [], []
    for number, document in enumerate(corpus.documents):
        for chunk in chunk_text(document, max_tokens, overlap, count):
            spans.append(Span(number, chunk.start, chunk.end))
            texts.append(chunk.content)
    vectors = _embed(texts, f"{max_tokens}-{overlap}")

    user, workspaces = _store(conn, corpus, spans, texts, vectors)
    found: dict[KeywordSetting, list[Ranking]] = {setting: [] for setting in keyword_settings}
    nearest = []
    for question in questions:
        # Every result, and not only 50, so ties at the edge can be reversed fairly.
        scope = {
            "user_id": user,
            "workspace_id": workspaces[question.workspace],
            "limit": len(texts),
        }
        for function, normalisation in keyword_settings:
            sql = KEYWORD_SQL.replace(RANK_CALL, f"{function}(")
            params = {**scope, "question": question.text, "normalisation": normalisation}
            rows = conn.execute(sql.encode(), params).fetchall()
            found[function, normalisation].append(_ranking(rows))
        embedding = to_sql(get_embedder().embed_query(question.text))
        rows = conn.execute(VECTOR_SQL, {**scope, "embedding": embedding}).fetchall()
        nearest.append(_ranking(rows))
    return Index(spans, found, nearest)


def _insert(conn: Connection, sql: str, *values: object) -> object:
    row = conn.execute(sql.encode(), values).fetchone()
    if row is None:
        raise RuntimeError("insert returned nothing")
    return row[0]


def _store(
    conn: Connection, corpus: Corpus, spans: list[Span], texts: list[str], vectors: Vectors
) -> tuple[object, dict[int, object]]:
    """Returns the user who searches, who is a member of every workspace."""
    conn.execute("truncate workspaces, users restart identity cascade")
    user = _insert(
        conn,
        """
        insert into users (email, display_name, password_hash)
        values ('eval@example.test', 'Evaluation', 'none') returning id
        """,
    )
    workspaces: dict[int, object] = {}
    documents = []
    for workspace in corpus.workspaces:
        if workspace not in workspaces:
            workspaces[workspace] = _insert(
                conn, "insert into workspaces (name) values ('Evaluation') returning id"
            )
            conn.execute(
                """
                insert into workspace_members (workspace_id, user_id, role)
                values (%s, %s, 'viewer')
                """,
                (workspaces[workspace], user),
            )
        documents.append(
            _insert(
                conn,
                """
                insert into documents (workspace_id, title, visibility, status)
                values (%s, 'Evaluation', 'workspace', 'ready') returning id
                """,
                workspaces[workspace],
            )
        )

    # Chunk number n gets database id n, so results can be read back without a lookup.
    with (
        conn.cursor() as cur,
        cur.copy(
            """
            copy chunks (id, document_id, ordinal, start_char, end_char, content, embedding)
            from stdin
            """
        ) as copy,
    ):
        for number, (span, text, vector) in enumerate(zip(spans, texts, vectors, strict=True)):
            copy.write_row(
                (
                    number,
                    documents[span.document],
                    number,
                    span.start,
                    span.end,
                    text,
                    to_sql(vector),
                )
            )
    conn.execute("analyze")
    return user, workspaces
