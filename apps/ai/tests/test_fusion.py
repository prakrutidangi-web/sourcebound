"""For the stage 4 exercise. The classes match its steps."""

import pytest

from sourcebound_ai.fusion import reciprocal_rank_fusion


def ids(keyword: list[int], vector: list[int], k: int = 60, weight: float = 0.5) -> list[int]:
    fused = reciprocal_rank_fusion(keyword, vector, k=k, vector_weight=weight)
    return [chunk_id for chunk_id, _ in fused]


class TestStep1Scores:
    def test_one_ranking_keeps_its_order_and_positions_start_at_one(self) -> None:
        fused = reciprocal_rank_fusion([7, 3], [], k=10, vector_weight=0.5)
        assert [chunk_id for chunk_id, _ in fused] == [7, 3]
        assert [score for _, score in fused] == pytest.approx([0.5 / 11, 0.5 / 12])

    def test_an_id_in_both_rankings_adds_both_scores(self) -> None:
        fused = reciprocal_rank_fusion([1, 2], [3, 2], k=60, vector_weight=0.5)
        assert fused[0][0] == 2
        assert fused[0][1] == pytest.approx(0.5 / 62 + 0.5 / 62)
        assert len(fused) == 3

    def test_nothing_found(self) -> None:
        assert reciprocal_rank_fusion([], [], k=60, vector_weight=0.5) == []


class TestStep2Weights:
    def test_the_vector_weight_favours_the_vector_ranking(self) -> None:
        assert ids([1], [2], weight=0.7) == [2, 1]
        assert ids([2], [1], weight=0.3) == [2, 1]

    def test_the_two_weights_add_up_to_one(self) -> None:
        fused = dict(reciprocal_rank_fusion([1], [2], k=10, vector_weight=0.7))
        assert fused == {1: pytest.approx(0.3 / 11), 2: pytest.approx(0.7 / 11)}


class TestStep3Ties:
    def test_equal_scores_put_the_smaller_id_first(self) -> None:
        assert ids([9, 4], [4, 9]) == [4, 9]
        assert ids([8], [5]) == [5, 8]
