"""Reads my-questions as a corpus: 40 questions over 12 documents searched together."""

import re
import tomllib
from pathlib import Path

from check_questions import FOLDER, read_documents
from corpus import Corpus, Kind, Question, Span

from sourcebound_ai.extraction import clean, extract_text


def locate(quote: str, text: str) -> tuple[int, int]:
    """Where a quote is in a document. Spaces and line breaks may differ."""
    letters = [re.escape(letter) for letter in re.sub(r"\s+", "", clean(quote))]
    found = [match.span() for match in re.finditer(r"\s*".join(letters), text)]
    if len(found) != 1:
        raise ValueError(f"quote appears {len(found)} times: {quote[:60]!r}")
    return found[0]


def load(folder: Path = FOLDER) -> Corpus:
    names = sorted(read_documents(folder / "documents")[0])
    texts = [
        extract_text((folder / "documents" / name).read_bytes(), "application/pdf").content
        for name in names
    ]
    questions = []
    for item in tomllib.loads((folder / "questions.toml").read_text("utf-8"))["question"]:
        spans = []
        for evidence in item.get("evidence", []):
            document = names.index(evidence["document"])
            spans.append(Span(document, *locate(evidence["quote"], texts[document])))
        answerable = item.get("answerable", True)
        questions.append(
            Question(
                id=item["id"],
                text=item["question"],
                workspace=0,
                kind=Kind.SCORED if answerable else Kind.UNANSWERABLE,
                annotators=(tuple(spans),) if answerable else (),
            )
        )
    return Corpus(texts, [0] * len(texts), questions)
