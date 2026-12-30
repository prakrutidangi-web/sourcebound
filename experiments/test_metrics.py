"""For the stage 4 exercise. The classes match its steps."""

import pytest
from metrics import recall_at_k, reciprocal_rank


class TestStep4Recall:
    def test_counts_paragraphs_and_not_chunks(self) -> None:
        # Two chunks match the same paragraph, so only one of two paragraphs is found.
        assert recall_at_k([{0}, {0}, set()], evidence_count=2, k=5) == pytest.approx(0.5)

    def test_one_chunk_can_match_several_paragraphs(self) -> None:
        assert recall_at_k([set(), {0, 2}], evidence_count=3, k=5) == pytest.approx(2 / 3)

    def test_ignores_everything_after_the_first_k(self) -> None:
        matches: list[set[int]] = [set(), set(), {0}, {1}]
        assert recall_at_k(matches, evidence_count=2, k=2) == 0
        assert recall_at_k(matches, evidence_count=2, k=3) == pytest.approx(0.5)

    def test_nothing_retrieved(self) -> None:
        assert recall_at_k([], evidence_count=1, k=5) == 0


class TestStep5ReciprocalRank:
    def test_uses_the_first_match_only(self) -> None:
        assert reciprocal_rank([{1}, {0}]) == 1
        assert reciprocal_rank([set(), set(), {0}, {1}]) == pytest.approx(1 / 3)

    def test_no_match_is_zero(self) -> None:
        assert reciprocal_rank([set(), set()]) == 0
        assert reciprocal_rank([]) == 0
