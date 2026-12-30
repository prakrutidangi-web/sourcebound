import numpy as np
import pytest
from corpus import Kind, Question, Span
from scoring import (
    METRICS,
    Bootstrap,
    Words,
    auroc,
    best_cutoff,
    coverage,
    find_words,
    first_tokens,
    matches,
    score,
    wilson,
)


def span(start: int, end: int, document: int = 0) -> Span:
    return Span(document, start, end)


def words(text: str) -> Words:
    """Every word is one token."""
    found = np.array(find_words(text))
    return Words(found[:, 0], found[:, 1], np.arange(len(found) + 1))


class TestMatches:
    def test_half_of_the_shorter_text_is_enough(self) -> None:
        assert matches(span(0, 100), span(50, 1000))  # half of the chunk
        assert not matches(span(0, 100), span(51, 1000))
        assert matches(span(0, 1000), span(990, 1010))  # half of a short paragraph

    def test_other_documents_never_match(self) -> None:
        assert not matches(span(0, 100), span(0, 100, document=1))


class TestCoverage:
    def test_repeated_text_counts_once(self) -> None:
        assert coverage([span(0, 10), span(5, 15)], [span(0, 20)]) == 0.75

    def test_covers_part_of_several_paragraphs(self) -> None:
        assert coverage([span(5, 10)], [span(0, 10), span(20, 30)]) == 0.25

    def test_the_budget_cuts_the_last_chunk_at_a_whole_word(self) -> None:
        text = "aa bb cc dd ee ff"
        kept = first_tokens([span(12, 17), span(0, 11)], [words(text)], budget=4)
        assert [text[part.start : part.end] for part in kept] == ["ee ff", "aa bb"]

    def test_repeated_text_uses_budget_each_time(self) -> None:
        text = "aa bb cc"
        kept = first_tokens([span(0, 5), span(0, 5), span(6, 8)], [words(text)], budget=4)
        assert kept == [span(0, 5), span(0, 5)]


def test_score_has_a_row_for_each_annotator() -> None:
    text = "aa bb cc dd"
    question = Question("q", "?", 0, Kind.SCORED, ((span(0, 5),), (span(6, 8), span(9, 11))))
    rows = score([span(6, 8), span(0, 5)], question, [words(text)])
    named = [dict(zip(METRICS, row, strict=True)) for row in rows]
    assert [row["MRR"] for row in named] == [0.5, 1]
    assert [row["recall@5"] for row in named] == [1, 0.5]
    assert [row["coverage@1024"] for row in named] == [1, 0.5]


class TestIntervals:
    def test_no_variation_gives_no_width(self) -> None:
        assert Bootstrap(["a", "a", "b"]).interval(np.ones(3)) == (1, 1)

    def test_questions_of_one_paper_stay_together(self) -> None:
        # The same 200 answers. If they come from only 10 papers, we know much less.
        values = np.repeat([0.0, 1.0] * 5, 20)
        low, high = Bootstrap(range(200)).interval(values)
        paper_low, paper_high = Bootstrap(np.repeat(range(10), 20).tolist()).interval(values)
        assert high - low == pytest.approx(2 * 1.96 * 0.5 / 200**0.5, rel=0.05)
        assert paper_high - paper_low > 3 * (high - low)

    def test_wilson_matches_the_example_in_the_plan(self) -> None:
        assert wilson(7, 10) == pytest.approx((0.397, 0.892), abs=0.001)


class TestUnanswerable:
    def test_auroc(self) -> None:
        assert auroc(np.array([2.0, 3]), np.array([0.0, 1])) == 1
        assert auroc(np.array([1.0]), np.array([1.0])) == 0.5
        assert auroc(np.array([1.0, 3]), np.array([2.0])) == 0.5

    def test_the_cutoff_separates_the_groups(self) -> None:
        assert best_cutoff(np.array([0.6, 0.8]), np.array([0.2, 0.5])) == 0.6
