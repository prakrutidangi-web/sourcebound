import random
from collections.abc import Sequence

import pytest

from sourcebound_ai.chunking import chunk_text, split_sentences
from sourcebound_ai.embedding import get_embedder


def words(texts: Sequence[str]) -> list[int]:
    """A simple counter: one token per word, plus two special ones."""
    return [len(text.split()) + 2 for text in texts]


def sentences(text: str) -> list[str]:
    return [text[start:end] for start, end in split_sentences(text)]


def contents(text: str, max_tokens: int, overlap: float = 0) -> list[str]:
    return [chunk.content for chunk in chunk_text(text, max_tokens, overlap, words)]


def test_splits_sentences() -> None:
    assert sentences('One. "Two!" Three?\n\nA heading\n\nUse a tool, e.g. this one. ') == [
        "One.",
        '"Two!"',
        "Three?",
        "A heading",
        "Use a tool, e.g. this one.",
    ]


def test_fills_chunks_with_whole_sentences_and_counts_special_tokens() -> None:
    # 6 tokens leave room for 4 words, because 2 are special.
    assert contents("A b. C d. E f.", 6) == ["A b. C d.", "E f."]
    assert contents("A b. C d. E f.", 5) == ["A b.", "C d.", "E f."]


def test_overlap_repeats_whole_sentences_within_its_budget() -> None:
    text = "A b c. D. E f g. H."
    assert contents(text, 6, 0.2) == ["A b c. D.", "D. E f g.", "H."]


def test_a_long_sentence_is_split_between_words() -> None:
    chunks = contents("one two three four five six seven", 5)
    assert " ".join(chunks) == "one two three four five six seven"
    assert all(len(chunk.split()) <= 3 for chunk in chunks)


def test_empty_text_has_no_chunks() -> None:
    assert contents(" \n ", 10) == []


@pytest.mark.parametrize("max_tokens", [128, 256, 512])
@pytest.mark.parametrize("overlap", [0.0, 0.2])
def test_real_tokenizer_limit_and_positions_hold_for_awkward_text(
    max_tokens: int, overlap: float
) -> None:
    pick = random.Random(max_tokens)  # noqa: S311 - test data, not security
    parts = [
        "Café 🚀 launch. ",
        "数据处理" * 200,
        "x" * 3000,
        "a-b/c_d=" * 300,
        "[SEP] [CLS] ",
        "Plain words here. ",
        "\n\n",
        "no full stop ",
        "“Quoted.” ",
        "ﬁ e\u0301 \u200b",
    ]
    text = "".join(pick.choice(parts) for _ in range(300))
    count = get_embedder().count_tokens
    chunks = chunk_text(text, max_tokens, overlap, count)
    assert max(count([chunk.content for chunk in chunks])) <= max_tokens
    assert all(text[chunk.start : chunk.end] == chunk.content for chunk in chunks)
    # Nothing is lost: only spaces lie outside every chunk.
    covered = 0
    for chunk in chunks:
        assert not text[covered : chunk.start].strip()
        covered = max(covered, chunk.end)
    assert not text[covered:].strip()
