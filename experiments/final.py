"""Scores the frozen settings, once: `npm run eval:final`.

Runs on QASPER's test data and on my-questions, and follows docs/decisions/0013. It
refuses to run if results already exist or anything is uncommitted, so settings cannot be
adjusted after seeing them.
"""

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import own_questions
import qasper
from corpus import Corpus, Kind, Question, Span
from evaluate import evaluate
from index import RANK_CALL, Index, build, connect, measure_words
from report import Json, score_all, sections, table, with_interval
from scoring import METRICS, Words, matches, wilson

from sourcebound_ai import search

RESULTS = Path(__file__).parent / "results"
TEST_DATA = qasper.DATA / "qasper-test-v0.3.json"
SIZES = (128, 256, 512)
KEYWORD = (RANK_CALL.rstrip("("), search.KEYWORD_LENGTH_NORMALISATION)
FUSION = (search.FUSION_K, search.VECTOR_WEIGHT)
METHODS = ("keyword", "vector", "hybrid")


def frozen_commit() -> str:
    """The commit being scored. Stops if this is not a clean first run."""
    if done := [
        p.name for p in (RESULTS / "test.json", RESULTS / "my-questions.json") if p.exists()
    ]:
        sys.exit(f"Already scored: {', '.join(done)}. The plan allows one run.")

    def git(*arguments: str) -> str:
        command = ["git", *arguments]
        return subprocess.run(command, capture_output=True, text=True, check=True).stdout.strip()  # noqa: S603

    if git("status", "--porcelain"):
        sys.exit("Commit everything first, so the results belong to an exact version.")
    return git("rev-parse", "HEAD")


def check_settings(development: Json) -> None:
    chosen = development["chosen"]
    tuned = (tuple(chosen["keyword"]), chosen["overlap"], tuple(chosen["fusion"]), chosen["size"])
    used = (KEYWORD, search.CHUNK_OVERLAP, FUSION, search.CHUNK_TOKENS)
    if tuned != used:
        sys.exit(f"The app uses {used}, but tuning chose {tuned}.")


def cutoffs(development: Json, size: int) -> dict[str, float]:
    results = development["sizes"][str(size)]["unanswerable"]
    return {name: result["cut-off"] for name, result in results.items()}


def asked(corpus: Corpus) -> list[Question]:
    return [q for q in corpus.questions if q.kind in (Kind.SCORED, Kind.UNANSWERABLE)]


def run_qasper(corpus: Corpus, development: Json, commit: str) -> Json:
    questions, words = asked(corpus), measure_words(corpus.documents)
    sizes = {}
    with connect() as conn:
        for size in SIZES:
            index = build(conn, corpus, questions, size, search.CHUNK_OVERLAP, [KEYWORD])
            sizes[size] = evaluate(
                index,
                corpus,
                questions,
                words,
                keyword=KEYWORD,
                fusion=FUSION,
                cutoffs=cutoffs(development, size),
            )
            print(f"{size} tokens done", flush=True)
    return {"commit": commit, "questions": corpus.counts(), "sizes": sizes}


def run_own(corpus: Corpus, development: Json, commit: str) -> Json:
    questions, words = asked(corpus), measure_words(corpus.documents)
    size = search.CHUNK_TOKENS
    with connect() as conn:
        index = build(conn, corpus, questions, size, search.CHUNK_OVERLAP, [KEYWORD])
    limits = cutoffs(development, size)
    result = evaluate(
        index,
        corpus,
        questions,
        words,
        keyword=KEYWORD,
        fusion=FUSION,
        cutoffs=limits,
        # These are treated as independent, because there are too few documents to resample.
        groups=[q.id for q in questions if q.kind == Kind.SCORED],
    )
    return {
        "commit": commit,
        "size": size,
        "cut-offs": limits,
        "summary": result,
        "each question": each_question(index, questions, words, limits),
    }


def first_match(ranking: list[int], chunks: list[Span], evidence: tuple[Span, ...]) -> int | None:
    for position, number in enumerate(ranking, start=1):
        if any(matches(chunks[number], span) for span in evidence):
            return position
    return None


def each_question(
    index: Index, questions: list[Question], words: list[Words], limits: dict[str, float]
) -> list[Json]:
    lists = {
        "keyword": [r.forward for r in index.keyword[KEYWORD]],
        "vector": [r.forward for r in index.vector],
        "hybrid": index.fuse(KEYWORD, *FUSION),
    }
    tops = {"keyword": index.keyword[KEYWORD], "vector": index.vector}
    rows = []
    for i, question in enumerate(questions):
        row: Json = {
            "id": question.id,
            "question": question.text,
            "accepted": {name: tops[name][i].top_score >= limits[name] for name in limits},
            "top score": {name: tops[name][i].top_score for name in limits},
        }
        if question.kind == Kind.SCORED:
            evidence = question.annotators[0]
            for method in METHODS:
                ranking = lists[method][i][:50]
                scores = score_all([ranking], index.chunks, [question], words).best[0]
                row[method] = {
                    "first match": first_match(ranking, index.chunks, evidence),
                    "recall@5": float(scores[METRICS.index("recall@5")]),
                    "coverage@1024": float(scores[METRICS.index("coverage@1024")]),
                }
        rows.append(row)
    return rows


def write_test(result: Json) -> str:
    return "\n".join(
        [
            "# Results on QASPER's test data\n",
            f"Scored once, from commit `{result['commit']}`, with settings frozen beforehand."
            " See [decision 0013](../../docs/decisions/0013-search-experiment-plan.md).\n",
            "Brackets show 95% confidence intervals from resampling papers.\n",
            "## Questions\n",
            table(["Questions", "Count"], [[k, str(v)] for k, v in result["questions"].items()]),
            sections(result["sizes"]),
        ]
    )


def count_with_interval(successes: int, total: int) -> str:
    low, high = wilson(successes, total)
    return f"{successes} of {total} ({low:.0%} to {high:.0%})"


def write_own(result: Json) -> str:
    summary, rows = result["summary"], result["each question"]
    answerable = [row for row in rows if "hybrid" in row]
    shown = METRICS[:4]
    parts = [
        "# Results on my own 40 questions\n",
        "**A small sanity check, not proof.** Scored once, from commit"
        f" `{result['commit']}`, with {result['size']}-token chunks and settings tuned only on"
        " QASPER. All 12 documents are searched together. The documents are fictional and"
        " AI-written, so they may be easier to search than real ones. See"
        " [decision 0013](../../docs/decisions/0013-search-experiment-plan.md).\n",
        "## The 30 questions with answers\n",
        "Brackets show 95% confidence intervals from resampling the questions 10,000 times."
        " Several questions share a document, so the real uncertainty is probably larger.\n",
        table(
            ["Method", *shown],
            [
                [
                    method,
                    *(
                        with_interval(
                            summary["methods"][method][m]["value"],
                            summary["methods"][method][m]["interval"],
                        )
                        for m in shown
                    ),
                ]
                for method in (*METHODS, "random")
            ],
        ),
        "## Recognising questions without an answer\n",
        "Each cut-off was chosen on QASPER, where one paper is searched at a time. Brackets"
        " show 95% Wilson intervals.\n",
        table(
            [
                "Score",
                "Cut-off",
                "Unanswerable, correctly rejected",
                "Answerable, wrongly rejected",
            ],
            [
                [
                    name,
                    f"{r['cut-off']:.4f}",
                    count_with_interval(
                        r["unanswerable, total"] - r["unanswerable, wrongly accepted"],
                        r["unanswerable, total"],
                    ),
                    count_with_interval(r["answerable, wrongly rejected"], r["answerable, total"]),
                ]
                for name, r in summary["unanswerable"].items()
            ],
        ),
        "## Every question with an answer\n",
        "Position of the first matching chunk / recall@5 / evidence coverage at 1,024 tokens."
        " A dash means no match in the first 50.\n",
        table(
            ["", "Question", *METHODS],
            [
                [
                    row["id"],
                    row["question"].replace("|", "\\|"),
                    *(
                        f"{row[m]['first match'] or '-'} / {row[m]['recall@5']:.2f}"
                        f" / {row[m]['coverage@1024']:.2f}"
                        for m in METHODS
                    ),
                ]
                for row in answerable
            ],
        ),
        "## Every question without an answer\n",
        "The best score found, and whether the cut-off rejected it, which is correct.\n",
        table(
            ["", "Question", "keyword", "vector"],
            [
                [
                    row["id"],
                    row["question"].replace("|", "\\|"),
                    *(
                        f"{row['top score'][name]:.3f},"
                        f" {'accepted' if row['accepted'][name] else 'rejected'}"
                        for name in ("keyword", "vector")
                    ),
                ]
                for row in rows
                if "hybrid" not in row
            ],
        ),
    ]
    return "\n".join(parts)


def save(name: str, result: Json, report: str) -> None:
    (RESULTS / f"{name}.json").write_text(json.dumps(result, indent=2) + "\n")
    (RESULTS / f"{name}.md").write_text(report)
    print(f"Saved results/{name}.md", flush=True)


def main() -> None:
    commit = frozen_commit()
    development = json.loads((RESULTS / "development.json").read_text())
    check_settings(development)
    # Load both before scoring either, so a missing file or a bad quote stops here.
    test, own = qasper.load(TEST_DATA), own_questions.load()
    result = run_qasper(test, development, commit)
    save("test", result, write_test(result))
    result = run_own(own, development, commit)
    save("my-questions", result, write_own(result))


if __name__ == "__main__":
    np.seterr(all="raise")
    main()
