"""Scores rankings against the marked evidence. The rules are in docs/decisions/0013."""

import re
from collections.abc import Hashable, Sequence
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt
from corpus import Question, Span
from metrics import recall_at_k, reciprocal_rank

Floats = npt.NDArray[np.float64]

METRICS = (
    "coverage@1024",
    "coverage@2048",
    "recall@5",
    "MRR",
    "recall@5, any overlap",
    "MRR, any overlap",
)
MAIN = METRICS.index("coverage@1024")
BUDGETS = (1024, 2048)
DEPTH = 50  # MRR looks at the first 50


def overlap(a: Span, b: Span) -> int:
    if a.document != b.document:
        return 0
    return max(0, min(a.end, b.end) - max(a.start, b.start))


def matches(chunk: Span, evidence: Span) -> bool:
    """At least half of the shorter one lies inside the other."""
    shorter = min(chunk.end - chunk.start, evidence.end - evidence.start)
    return overlap(chunk, evidence) * 2 >= shorter


@dataclass(frozen=True)
class Words:
    """Where each word of a document is. `tokens_before[i]` counts the tokens before word i,
    and has one extra entry at the end for the total."""

    starts: npt.NDArray[np.int64]
    ends: npt.NDArray[np.int64]
    tokens_before: npt.NDArray[np.int64]

    def cut(self, span: Span, tokens: int) -> tuple[Span, int]:
        """The start of the span, up to the last whole word that fits, and its tokens."""
        first = int(np.searchsorted(self.starts, span.start))
        stop = int(np.searchsorted(self.starts, span.end))
        limit = self.tokens_before[first] + tokens
        stop = min(stop, int(np.searchsorted(self.tokens_before, limit, side="right")) - 1)
        if stop <= first:
            return Span(span.document, span.start, span.start), 0
        used = int(self.tokens_before[stop] - self.tokens_before[first])
        end = min(int(self.ends[stop - 1]), span.end)
        return Span(span.document, span.start, end), used


def find_words(text: str) -> list[tuple[int, int]]:
    return [match.span() for match in re.finditer(r"\S+", text)]


def first_tokens(ranking: Sequence[Span], words: Sequence[Words], budget: int) -> list[Span]:
    """What fits in the budget. Repeated text uses budget each time."""
    kept = []
    for chunk in ranking:
        part, used = words[chunk.document].cut(chunk, budget)
        kept.append(part)
        budget -= used
        if budget <= 0 or part.end < chunk.end:
            break
    return kept


def coverage(kept: Sequence[Span], evidence: Sequence[Span]) -> float:
    """The share of the evidence's characters found in `kept`, each counted once."""
    covered = 0
    for paragraph in evidence:
        reached = paragraph.start
        for part in sorted(kept, key=lambda span: span.start):
            if part.document != paragraph.document:
                continue
            start, end = max(part.start, reached), min(part.end, paragraph.end)
            if end > start:
                covered += end - start
                reached = end
    return covered / sum(paragraph.end - paragraph.start for paragraph in evidence)


def score(ranking: Sequence[Span], question: Question, words: Sequence[Words]) -> Floats:
    """One row per annotator and one column per metric."""
    ranking = ranking[:DEPTH]
    kept = [first_tokens(ranking, words, budget) for budget in BUDGETS]
    rows = []
    for evidence in question.annotators:
        half = [{i for i, e in enumerate(evidence) if matches(c, e)} for c in ranking]
        touch = [{i for i, e in enumerate(evidence) if overlap(c, e) > 0} for c in ranking]
        rows.append(
            [
                *(coverage(part, evidence) for part in kept),
                recall_at_k(half, len(evidence), 5),
                reciprocal_rank(half),
                recall_at_k(touch, len(evidence), 5),
                reciprocal_rank(touch),
            ]
        )
    return np.array(rows)


class Bootstrap:
    """95% intervals from resampling whole groups, such as papers, with replacement.

    One object uses the same resamples every time, so differences between methods are
    measured on the same papers.
    """

    def __init__(self, groups: Sequence[Hashable], seed: int = 0, resamples: int = 10_000) -> None:
        numbers = {group: i for i, group in enumerate(dict.fromkeys(groups))}
        self._group = np.array([numbers[group] for group in groups])
        self._size = len(numbers)
        # How often each group was drawn in each resample.
        self._drawn = np.random.default_rng(seed).multinomial(
            self._size, np.full(self._size, 1 / self._size), size=resamples
        )
        self._questions = self._drawn @ np.bincount(self._group, minlength=self._size)

    def interval(self, values: Floats) -> tuple[float, float]:
        """The middle 95% of the resampled averages of one value per question."""
        sums = np.bincount(self._group, weights=values, minlength=self._size)
        low, high = np.percentile(self._drawn @ sums / self._questions, [2.5, 97.5])
        return float(low), float(high)


def auroc(positive: Floats, negative: Floats) -> float:
    """The chance that a random positive scores above a random negative. Ties count half."""
    above = (positive[:, None] > negative).mean()
    equal = (positive[:, None] == negative).mean()
    return float(above + equal / 2)


def best_cutoff(answerable: Floats, unanswerable: Floats) -> float:
    """The score at or above which a question counts as answerable, chosen to maximise the
    average of the two correct rates. The lowest such score wins a tie."""
    candidates = np.unique(np.concatenate([answerable, unanswerable]))
    rates = [((answerable >= c).mean() + (unanswerable < c).mean()) / 2 for c in candidates]
    return float(candidates[int(np.argmax(rates))])


def wilson(successes: int, total: int) -> tuple[float, float]:
    """A 95% interval for a proportion that behaves well with small counts."""
    z = 1.959964
    p = successes / total
    middle = p + z * z / (2 * total)
    spread = z * float(np.sqrt(p * (1 - p) / total + z * z / (4 * total * total)))
    scale = 1 + z * z / total
    return (middle - spread) / scale, (middle + spread) / scale
