"""Measures how well a ranking finds the evidence for one question.

Both functions receive `matches`: one set per retrieved chunk, best chunk first. Each set
holds the numbers of the evidence paragraphs that chunk matches, and is empty if it
matches none. For example, with evidence paragraphs 0 and 1:

    [set(), {0}, set(), {0, 1}]

means the second chunk matches paragraph 0, and the fourth matches both.
"""

from collections.abc import Sequence
from collections.abc import Set as AbstractSet

Matches = Sequence[AbstractSet[int]]


def recall_at_k(matches: Matches, evidence_count: int, k: int) -> float:
    """The share of evidence paragraphs matched by at least one of the first k chunks."""
    found: set[int] = set().union(*matches[:k])
    return len(found) / evidence_count


def reciprocal_rank(matches: Matches) -> float:
    """1 / the position of the first chunk that matches anything, or 0 if none does.

    Positions start at 1. MRR is the average of this over all questions.
    """
    for position, matched in enumerate(matches, start=1):
        if matched:
            return 1 / position
    return 0.0
