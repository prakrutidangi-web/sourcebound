"""Finds the passages that best match a question.

Two searches run and their rankings are combined:
  - keyword: PostgreSQL full-text search, matching any word of the question
  - vector: closeness in meaning, by comparing embeddings

Both join to visible_documents, so a passage the person may not see is never ranked,
counted or returned. Filtering afterwards would be easier to forget, and hidden passages
could still push visible ones out of the top 50.
"""

from dataclasses import dataclass
from uuid import UUID

import psycopg
from psycopg.rows import class_row

from sourcebound_ai.fusion import reciprocal_rank_fusion

AsyncConnection = psycopg.AsyncConnection[tuple[object, ...]]

# How many results each search passes on to be combined.
CANDIDATES = 50

# Starting values from docs/decisions/0013. The experiment will confirm or change them.
CHUNK_TOKENS = 256
CHUNK_OVERLAP = 0.0
KEYWORD_LENGTH_NORMALISATION = 0
FUSION_K = 60
VECTOR_WEIGHT = 0.5

# Ties are broken by c.id. Ids grow in reading order, so earlier passages come first and
# the same question always gives the same order.
KEYWORD_SQL = """
    select c.id, ts_rank(c.search_vector, q, %(normalisation)s) as score
    from visible_documents(%(user_id)s) v
    join documents d on d.id = v.document_id and d.workspace_id = %(workspace_id)s
    join chunks c on c.document_id = d.id
    cross join any_word_query(%(question)s) q
    where c.search_vector @@ q
    order by score desc, c.id
    limit %(limit)s
"""

# <=> is cosine distance, so 1 minus it is cosine similarity. There is no vector index:
# every visible passage is compared, which is exact.
VECTOR_SQL = """
    select c.id, 1 - (c.embedding <=> %(embedding)s::vector) as score
    from visible_documents(%(user_id)s) v
    join documents d on d.id = v.document_id and d.workspace_id = %(workspace_id)s
    join chunks c on c.document_id = d.id
    order by c.embedding <=> %(embedding)s::vector, c.id
    limit %(limit)s
"""

# Checks permission again, because access could be removed between the two queries.
DETAILS_SQL = """
    select c.id, c.document_id, d.title, c.start_char, c.end_char, c.content,
           (select p.page_number from document_pages p
            where p.document_id = c.document_id and p.start_char <= c.start_char
            order by p.start_char desc, p.page_number desc limit 1) as page
    from visible_documents(%(user_id)s) v
    join documents d on d.id = v.document_id and d.workspace_id = %(workspace_id)s
    join chunks c on c.document_id = d.id
    where c.id = any(%(ids)s)
"""


@dataclass(frozen=True)
class Passage:
    """Part of a document. Positions count Unicode characters. Text files have no pages."""

    id: int
    document_id: UUID
    title: str
    start_char: int
    end_char: int
    content: str
    page: int | None


async def search(
    conn: AsyncConnection,
    *,
    user_id: UUID,
    workspace_id: UUID,
    question: str,
    embedding: str,
    limit: int,
) -> list[Passage]:
    """The best passages first. `user_id` must come from a checked session."""
    scope = {"user_id": user_id, "workspace_id": workspace_id}
    keyword = await conn.execute(
        KEYWORD_SQL,
        {
            **scope,
            "question": question,
            "normalisation": KEYWORD_LENGTH_NORMALISATION,
            "limit": CANDIDATES,
        },
    )
    keyword_ids = [int(str(row[0])) for row in await keyword.fetchall()]
    vector = await conn.execute(VECTOR_SQL, {**scope, "embedding": embedding, "limit": CANDIDATES})
    vector_ids = [int(str(row[0])) for row in await vector.fetchall()]

    ranked = reciprocal_rank_fusion(
        keyword_ids, vector_ids, k=FUSION_K, vector_weight=VECTOR_WEIGHT
    )
    best = [chunk_id for chunk_id, _ in ranked[:limit]]
    async with conn.cursor(row_factory=class_row(Passage)) as cur:
        await cur.execute(DETAILS_SQL, {**scope, "ids": best})
        passages = {passage.id: passage for passage in await cur.fetchall()}
    return [passages[chunk_id] for chunk_id in best if chunk_id in passages]
