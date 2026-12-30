"""Turns rankings into the numbers and tables promised in docs/decisions/0013."""

import os
from collections.abc import Callable, Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from typing import Any

import numpy as np
from corpus import Question, Span
from scoring import DEPTH, METRICS, Bootstrap, Floats, Words, auroc, best_cutoff, score

SHUFFLES = 200
Json = dict[str, Any]


@dataclass(frozen=True)
class Scores:
    """One row per question and one column per metric."""

    best: Floats  # each metric from its best annotator
    average: Floats  # over annotators


def score_all(
    rankings: Sequence[Sequence[int]],
    chunks: Sequence[Span],
    questions: Sequence[Question],
    words: Sequence[Words],
) -> Scores:
    rows = [
        score([chunks[number] for number in ranking[:DEPTH]], question, words)
        for ranking, question in zip(rankings, questions, strict=True)
    ]
    return Scores(
        np.array([row.max(axis=0) for row in rows]), np.array([row.mean(axis=0) for row in rows])
    )


def _shuffled(task: tuple[int, list[Span], Question, dict[int, Words]]) -> tuple[Floats, Floats]:
    seed, chunks, question, words = task
    rng = np.random.default_rng(seed)
    best, average = np.zeros(len(METRICS)), np.zeros(len(METRICS))
    by_document = [words.get(i) for i in range(max(words) + 1)]
    for _ in range(SHUFFLES):
        order = rng.permutation(len(chunks))[:DEPTH]
        rows = score([chunks[i] for i in order], question, by_document)  # type: ignore[arg-type]
        best += rows.max(axis=0)
        average += rows.mean(axis=0)
    return best / SHUFFLES, average / SHUFFLES


def score_random(
    chunks: Sequence[Span],
    questions: Sequence[Question],
    words: Sequence[Words],
    workspaces: Sequence[int],
) -> Scores:
    """The same chunks in random order, averaged over many shuffles of each question."""
    by_workspace: dict[int, list[Span]] = {}
    for chunk in chunks:
        by_workspace.setdefault(workspaces[chunk.document], []).append(chunk)
    tasks = []
    for seed, question in enumerate(questions):
        own = by_workspace[question.workspace]
        tasks.append((seed, own, question, {c.document: words[c.document] for c in own}))
    with ProcessPoolExecutor(max(1, (os.cpu_count() or 2) - 4)) as pool:
        rows = list(pool.map(_shuffled, tasks, chunksize=20))
    return Scores(np.array([best for best, _ in rows]), np.array([mean for _, mean in rows]))


def summarise(scores: Scores, bootstrap: Bootstrap) -> Json:
    return {
        name: {
            "value": float(scores.best[:, column].mean()),
            "interval": bootstrap.interval(scores.best[:, column]),
            "average over annotators": float(scores.average[:, column].mean()),
        }
        for column, name in enumerate(METRICS)
    }


def compare(a: Scores, b: Scores, bootstrap: Bootstrap) -> Json:
    """How much better a is than b, on the same questions and the same resamples."""
    difference = a.best - b.best
    return {
        name: {
            "difference": float(difference[:, column].mean()),
            "interval": bootstrap.interval(difference[:, column]),
        }
        for column, name in enumerate(METRICS)
    }


def answerability(answerable: Floats, unanswerable: Floats, cutoff: float | None = None) -> Json:
    """Without a cut-off, chooses the best one for these questions."""
    cutoff = best_cutoff(answerable, unanswerable) if cutoff is None else cutoff
    return {
        "AUROC": auroc(answerable, unanswerable),
        "cut-off": cutoff,
        "unanswerable, wrongly accepted": int((unanswerable >= cutoff).sum()),
        "unanswerable, total": len(unanswerable),
        "answerable, wrongly rejected": int((answerable < cutoff).sum()),
        "answerable, total": len(answerable),
    }


def table(header: Sequence[str], rows: Sequence[Sequence[str]]) -> str:
    lines = ["| " + " | ".join(row) + " |" for row in [header, ["---"] * len(header), *rows]]
    return "\n".join(lines) + "\n"


def with_interval(value: float, interval: Sequence[float], sign: str = "") -> str:
    return f"{value:{sign}.3f} ({interval[0]:{sign}.3f} to {interval[1]:{sign}.3f})"


def sections(sizes: dict[int, Json], heading: Callable[[str], str] = "## {}\n".format) -> str:
    """The tables shared by the development and the test reports."""
    methods = ("keyword", "vector", "hybrid", "random")
    main_metrics = METRICS[:4]
    parts = [heading("Results by method and chunk size")]
    parts.append(
        table(
            ["Chunk size", "Method", *main_metrics],
            [
                [
                    str(size),
                    method,
                    *(
                        with_interval(
                            result["methods"][method][m]["value"],
                            result["methods"][method][m]["interval"],
                        )
                        for m in main_metrics
                    ),
                ]
                for size, result in sizes.items()
                for method in methods
            ],
        )
    )
    parts.append(heading("Main comparisons: evidence coverage at 1,024 tokens"))
    parts.append(
        table(
            ["Chunk size", "Hybrid minus keyword", "Hybrid minus vector"],
            [
                [
                    str(size),
                    *(
                        with_interval(
                            result["comparisons"][other][METRICS[0]]["difference"],
                            result["comparisons"][other][METRICS[0]]["interval"],
                            "+",
                        )
                        for other in ("keyword", "vector")
                    ),
                ]
                for size, result in sizes.items()
            ],
        )
    )
    parts.append(heading("Checks on the scoring rules"))
    parts.append(
        "Hybrid search only. Each column changes one rule.\n\n"
        + table(
            [
                "Chunk size",
                "Metric",
                "As planned",
                "Average annotator",
                "Without disputed questions",
                "Ties reversed",
            ],
            [
                [
                    str(size),
                    m,
                    f"{result['methods']['hybrid'][m]['value']:.3f}",
                    f"{result['methods']['hybrid'][m]['average over annotators']:.3f}",
                    f"{result['without disputed']['hybrid'][m]:.3f}",
                    f"{result['ties reversed']['hybrid'][m]:.3f}",
                ]
                for size, result in sizes.items()
                for m in main_metrics
            ],
        )
    )
    parts.append(
        "If any overlap at all counted as a match:\n\n"
        + table(
            ["Chunk size", "Method", *METRICS[4:]],
            [
                [
                    str(size),
                    method,
                    *(f"{result['methods'][method][m]['value']:.3f}" for m in METRICS[4:]),
                ]
                for size, result in sizes.items()
                for method in methods
            ],
        )
    )
    parts.append(heading("Questions without an answer"))
    parts.append(
        table(
            [
                "Chunk size",
                "Score",
                "AUROC",
                "Cut-off",
                "Unanswerable, wrongly accepted",
                "Answerable, wrongly rejected",
            ],
            [
                [
                    str(size),
                    name,
                    f"{r['AUROC']:.3f}",
                    f"{r['cut-off']:.4f}",
                    f"{r['unanswerable, wrongly accepted']} of {r['unanswerable, total']}",
                    f"{r['answerable, wrongly rejected']} of {r['answerable, total']}",
                ]
                for size, result in sizes.items()
                for name, r in result["unanswerable"].items()
            ],
        )
    )
    return "\n".join(parts)
