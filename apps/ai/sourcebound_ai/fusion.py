"""Combines two rankings into one."""

from collections.abc import Sequence


def reciprocal_rank_fusion(
    keyword_ids: Sequence[int],
    vector_ids: Sequence[int],
    *,
    k: int,
    vector_weight: float,
) -> list[tuple[int, float]]:
    """Returns (id, score) for every id in either ranking, best first.

    Each ranking lists ids from best to worst. An id at position 1, 2, 3... of a ranking
    earns weight / (k + position). An id in both rankings adds the two together.

    - The vector ranking has weight `vector_weight`.
    - The keyword ranking has weight 1 - `vector_weight`.
    - Equal scores are ordered by the smaller id first, so results never shuffle.
    """
    scores: dict[int, float] = {}
    rankings = ((keyword_ids, 1 - vector_weight), (vector_ids, vector_weight))
    for ranking, weight in rankings:
        for position, chunk_id in enumerate(ranking, start=1):
            scores[chunk_id] = scores.get(chunk_id, 0.0) + weight / (k + position)
    return sorted(scores.items(), key=lambda item: (-item[1], item[0]))
