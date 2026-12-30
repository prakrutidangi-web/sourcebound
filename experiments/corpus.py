"""The shared shape of the two question sets: documents, questions and evidence."""

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum


@dataclass(frozen=True)
class Span:
    """Characters `start` up to `end` of document number `document`."""

    document: int
    start: int
    end: int


class Kind(StrEnum):
    SCORED = "scored"
    UNANSWERABLE = "unanswerable"
    NO_TEXT = "excluded: evidence is only figures or tables, or missing"
    HEADING_ONLY = "excluded: evidence is only a heading"


@dataclass(frozen=True)
class Question:
    id: str
    text: str
    workspace: int
    kind: Kind
    # One entry per annotator who marked a paragraph: the places they marked.
    annotators: tuple[tuple[Span, ...], ...] = ()
    # Someone marked evidence, but someone else said "unanswerable".
    disputed: bool = False


@dataclass(frozen=True)
class Corpus:
    """Each question searches all the documents of its own workspace, and nothing else."""

    documents: Sequence[str]
    workspaces: Sequence[int]  # the workspace of each document
    questions: Sequence[Question]

    def of_kind(self, kind: Kind) -> list[Question]:
        return [question for question in self.questions if question.kind == kind]

    def counts(self) -> dict[str, int]:
        counts = Counter(question.kind for question in self.questions)
        return {kind.value: counts[kind] for kind in Kind}
