"""Chooses settings on QASPER's development data: `npm run eval:tune`.

Follows docs/decisions/0013. Writes results/development.json and results/development.md.
"""

import json
import sys
import time
from pathlib import Path

import qasper
from corpus import Kind
from evaluate import evaluate
from index import Index, KeywordSetting, build, connect, measure_words
from report import Json, score_all, sections, table
from scoring import MAIN

RESULTS = Path(__file__).parent / "results"
SIZES = (128, 256, 512)
OVERLAPS = (0.0, 0.2)
KEYWORD_SETTINGS: list[KeywordSetting] = [
    ("ts_rank", 0),  # the default comes first
    ("ts_rank", 1),
    ("ts_rank_cd", 0),
    ("ts_rank_cd", 1),
]
FUSION_DEFAULT = (60, 0.5)
FUSION_SETTINGS = [(k, weight) for k in (10, 30, 60) for weight in (0.3, 0.5, 0.7)]
WORTHWHILE = 0.005  # a default is replaced only if something beats it by more than this


def choose[T](results: dict[T, float], default: T) -> T:
    best = max(results, key=lambda setting: results[setting])
    return best if results[best] - results[default] > WORTHWHILE else default


def main() -> None:
    started = time.monotonic()

    def say(message: str) -> None:
        print(f"{time.monotonic() - started:5.0f} s  {message}", flush=True)

    corpus = qasper.load(qasper.DATA / "qasper-dev-v0.3.json")
    if len(sys.argv) > 1:  # a quick look at whether the code works, on a few papers
        few = int(sys.argv[1])
        questions = [q for q in corpus.questions if q.workspace < few]
        corpus = type(corpus)(corpus.documents[:few], corpus.workspaces[:few], questions)
    asked = [q for q in corpus.questions if q.kind in (Kind.SCORED, Kind.UNANSWERABLE)]
    kept = [i for i, question in enumerate(asked) if question.kind == Kind.SCORED]
    scored = [asked[i] for i in kept]
    words = measure_words(corpus.documents)
    say(f"{corpus.counts()}")

    indexes: dict[tuple[int, float], Index] = {}
    with connect() as conn:
        for overlap in OVERLAPS:
            for size in SIZES:
                index = build(conn, corpus, asked, size, overlap, KEYWORD_SETTINGS)
                indexes[size, overlap] = index
                say(f"{size} tokens, {overlap:.0%} overlap: {len(index.chunks)} chunks searched")

    def coverage(index: Index, rankings: list[list[int]]) -> float:
        lists = [rankings[i] for i in kept]
        return float(score_all(lists, index.chunks, scored, words).best[:, MAIN].mean())

    def average(values: list[float]) -> float:
        return sum(values) / len(values)

    def keyword_coverage(setting: KeywordSetting, overlap: float) -> float:
        return average(
            [
                coverage(i, [r.forward for r in i.keyword[setting]])
                for i in (indexes[size, overlap] for size in SIZES)
            ]
        )

    def vector_coverage(overlap: float) -> float:
        return average(
            [
                coverage(i, [r.forward for r in i.vector])
                for i in (indexes[size, overlap] for size in SIZES)
            ]
        )

    by_keyword = {s: keyword_coverage(s, 0.0) for s in KEYWORD_SETTINGS}
    keyword = choose(by_keyword, KEYWORD_SETTINGS[0])
    by_overlap = {o: average([keyword_coverage(keyword, o), vector_coverage(o)]) for o in OVERLAPS}
    overlap = choose(by_overlap, 0.0)
    chosen = {size: indexes[size, overlap] for size in SIZES}
    by_fusion = {
        setting: average([coverage(i, i.fuse(keyword, *setting)) for i in chosen.values()])
        for setting in FUSION_SETTINGS
    }
    fusion = choose(by_fusion, FUSION_DEFAULT)
    say(f"chose {keyword}, overlap {overlap}, fusion {fusion}")

    sizes = {
        size: evaluate(index, corpus, asked, words, keyword=keyword, fusion=fusion)
        for size, index in chosen.items()
    }
    main_metric = "coverage@1024"
    best = max(
        ((size, method) for size in SIZES for method in ("keyword", "vector", "hybrid")),
        key=lambda pair: sizes[pair[0]]["methods"][pair[1]][main_metric]["value"],
    )
    say(f"best on the main metric: {best}")

    result: Json = {
        "questions": corpus.counts(),
        "tuning": {
            "keyword": {f"{f}, {n}": value for (f, n), value in by_keyword.items()},
            "overlap": {f"{o:.0%}": value for o, value in by_overlap.items()},
            "fusion": {f"k={k}, weight={w}": value for (k, w), value in by_fusion.items()},
        },
        "chosen": {
            "keyword": keyword,
            "overlap": overlap,
            "fusion": fusion,
            "size": best[0],
            "method": best[1],
        },
        "sizes": sizes,
    }
    if len(sys.argv) > 1:
        say("a partial run, so nothing was saved")
        return
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "development.json").write_text(json.dumps(result, indent=2) + "\n")
    (RESULTS / "development.md").write_text(write_report(result))


def write_report(result: Json) -> str:
    chosen = result["chosen"]
    parts = [
        "# Results on QASPER's development data\n",
        "Made by `npm run eval:tune`, following"
        " [decision 0013](../../docs/decisions/0013-search-experiment-plan.md)."
        " These settings were chosen on these same questions, so the results are"
        " slightly flattering. The test data gives the fair measurement.\n",
        "Brackets show 95% confidence intervals from resampling papers.\n",
        "## Questions\n",
        table(["Questions", "Count"], [[k, str(v)] for k, v in result["questions"].items()]),
        "## Tuning\n",
        "Evidence coverage at 1,024 tokens, averaged over the three chunk sizes. A default"
        f" is replaced only if something beats it by more than {WORTHWHILE}.\n",
    ]
    names = {
        "keyword": ("Keyword setting", f"{chosen['keyword'][0]}, {chosen['keyword'][1]}"),
        "overlap": ("Overlap", f"{chosen['overlap']:.0%}"),
        "fusion": ("Fusion setting", f"k={chosen['fusion'][0]}, weight={chosen['fusion'][1]}"),
    }
    for key, (title, winner) in names.items():
        rows = [
            [name, f"{value:.4f}", "chosen" if name == winner else ""]
            for name, value in result["tuning"][key].items()
        ]
        parts.append(table([title, "Coverage", ""], rows))
    parts.append(
        f"Best on the main metric: **{chosen['method']} search with {chosen['size']}-token"
        " chunks**.\n"
    )
    parts.append(sections(result["sizes"]))
    return "\n".join(parts)


if __name__ == "__main__":
    main()
