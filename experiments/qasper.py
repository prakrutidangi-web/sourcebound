"""Reads QASPER v0.3 as described in docs/decisions/0013."""

import json
import re
from pathlib import Path
from typing import Any

from corpus import Corpus, Kind, Question, Span

from sourcebound_ai.extraction import clean

DATA = Path(__file__).parent / "data" / "qasper"


def _key(text: str) -> str:
    """Evidence is copied from the paper, but its spacing sometimes differs."""
    return re.sub(r"\s+", "", clean(text))


def _read_paper(paper: dict[str, Any]) -> tuple[str, dict[str, tuple[int, int]], set[str]]:
    """The paper's text, where each paragraph is in it, and its headings."""
    text = ""
    paragraphs: dict[str, tuple[int, int]] = {}
    headings = set()
    for section in paper["full_text"]:
        heading = section["section_name"] or ""
        headings.add(_key(heading))
        for part, is_heading in [(heading, True), *((p, False) for p in section["paragraphs"])]:
            part = clean(part).strip()
            if not part:
                continue
            if text:
                text += "\n\n"
            if not is_heading:
                paragraphs.setdefault(_key(part), (len(text), len(text) + len(part)))
            text += part
    return text, paragraphs, headings


def _read_question(
    qa: dict[str, Any],
    number: int,
    paragraphs: dict[str, tuple[int, int]],
    headings: set[str],
) -> Question:
    annotators = []
    unanswerable = 0
    saw_heading = False
    for item in qa["answers"]:
        answer = item["answer"]
        if answer["unanswerable"]:
            unanswerable += 1
            continue
        spans = set()
        for evidence in answer["evidence"]:
            key = _key(evidence)
            if key in paragraphs:
                spans.add(Span(number, *paragraphs[key]))
            elif key in headings:
                saw_heading = True
            elif evidence.strip() and not evidence.startswith("FLOAT SELECTED"):
                raise ValueError(f"evidence not found in the paper: {evidence[:80]!r}")
        if spans:
            annotators.append(tuple(sorted(spans, key=lambda span: span.start)))

    if annotators:
        kind = Kind.SCORED
    elif unanswerable == len(qa["answers"]):
        kind = Kind.UNANSWERABLE
    else:
        kind = Kind.HEADING_ONLY if saw_heading else Kind.NO_TEXT
    return Question(
        id=qa["question_id"],
        text=qa["question"].strip(),
        workspace=number,
        kind=kind,
        annotators=tuple(annotators),
        disputed=kind == Kind.SCORED and unanswerable > 0,
    )


def load(path: Path) -> Corpus:
    papers: dict[str, dict[str, Any]] = json.loads(path.read_text("utf-8"))
    documents, questions = [], []
    for number, paper in enumerate(papers.values()):
        text, paragraphs, headings = _read_paper(paper)
        documents.append(text)
        questions += [_read_question(qa, number, paragraphs, headings) for qa in paper["qas"]]
    return Corpus(documents, range(len(documents)), questions)
