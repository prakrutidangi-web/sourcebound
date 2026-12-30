"""Everything reported for one chunk size with fixed settings."""

from collections.abc import Hashable, Sequence

import numpy as np
from corpus import Corpus, Kind, Question
from index import Index, KeywordSetting
from report import Json, answerability, compare, score_all, score_random, summarise
from scoring import METRICS, Bootstrap, Floats, Words


def evaluate(
    index: Index,
    corpus: Corpus,
    questions: Sequence[Question],
    words: Sequence[Words],
    *,
    keyword: KeywordSetting,
    fusion: tuple[int, float],
    cutoffs: dict[str, float] | None = None,
    groups: Sequence[Hashable] | None = None,
) -> Json:
    """`questions` are the ones the index was built with, in the same order.

    `groups` says which scored questions belong together when resampling. The default is
    by workspace, so by paper for QASPER.
    """
    kept = [i for i, question in enumerate(questions) if question.kind == Kind.SCORED]
    scored = [questions[i] for i in kept]
    bootstrap = Bootstrap(groups or [question.workspace for question in scored])

    def rankings(*, reverse: bool) -> dict[str, list[list[int]]]:
        side = "reverse" if reverse else "forward"
        found = {
            "keyword": [getattr(ranking, side) for ranking in index.keyword[keyword]],
            "vector": [getattr(ranking, side) for ranking in index.vector],
            "hybrid": index.fuse(keyword, *fusion, reverse=reverse),
        }
        return {method: [lists[i] for i in kept] for method, lists in found.items()}

    scores = {
        method: score_all(lists, index.chunks, scored, words)
        for method, lists in rankings(reverse=False).items()
    }
    reversed_scores = {
        method: score_all(lists, index.chunks, scored, words)
        for method, lists in rankings(reverse=True).items()
    }
    everything = {
        **scores,
        "random": score_random(index.chunks, scored, words, corpus.workspaces),
    }
    undisputed = np.array([not question.disputed for question in scored])

    def named(values: Floats) -> dict[str, float]:
        return {name: float(value) for name, value in zip(METRICS, values, strict=True)}

    unanswerable = np.array([question.kind == Kind.UNANSWERABLE for question in questions])
    answerable = np.array([question.kind == Kind.SCORED for question in questions])
    top = {
        "keyword": np.array([ranking.top_score for ranking in index.keyword[keyword]]),
        "vector": np.array([ranking.top_score for ranking in index.vector]),
    }
    return {
        "chunks": len(index.chunks),
        "methods": {name: summarise(s, bootstrap) for name, s in everything.items()},
        "comparisons": {
            other: compare(scores["hybrid"], everything[other], bootstrap)
            for other in ("keyword", "vector", "random")
        },
        "without disputed": {
            name: named(s.best[undisputed].mean(axis=0)) for name, s in everything.items()
        },
        "ties reversed": {name: named(s.best.mean(axis=0)) for name, s in reversed_scores.items()},
        "unanswerable": {
            name: answerability(
                values[answerable], values[unanswerable], cutoffs[name] if cutoffs else None
            )
            for name, values in top.items()
        },
    }
