"""Cuts a document's text into passages small enough for the embedding model.

Every chunk is an exact slice of the text, so its positions can later be used to
highlight it. Sizes are counted by the function passed in, which should be the
embedding model's own tokenizer, including its special tokens.
"""

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from itertools import pairwise

# Counts the tokens of each text, including any special tokens.
CountTokens = Callable[[Sequence[str]], list[int]]


@dataclass(frozen=True)
class Chunk:
    """`content` is the document's text from `start` up to, not including, `end`."""

    start: int
    end: int
    content: str


@dataclass(frozen=True)
class _Piece:
    """A sentence, or part of one that is too long. `tokens` excludes special tokens."""

    start: int
    end: int
    tokens: int


# A sentence ends at . ! or ? (perhaps followed by a closing quote or bracket) when the
# next word does not start with a small letter, so "e.g. this" is not split. A blank line
# also ends one.
_SENTENCE_BREAK = re.compile(r"""(?<=[.!?])["'”’)\]]*\s+(?![a-z\s])|\n\s*\n""")


def split_sentences(text: str) -> list[tuple[int, int]]:
    """Positions of each sentence, without the spaces around it."""
    ends = [match.end() for match in _SENTENCE_BREAK.finditer(text)]
    spans = []
    for start, end in pairwise([0, *ends, len(text)]):
        sentence = text[start:end]
        if sentence.strip():
            first = start + len(sentence) - len(sentence.lstrip())
            spans.append((first, start + len(sentence.rstrip())))
    return spans


def _split_long(text: str, start: int, end: int, limit: int, count: CountTokens) -> list[_Piece]:
    """Halves a span that is too long, between words if it can, until every part fits."""
    special = count([""])[0]
    parts: list[_Piece] = []
    waiting = [(start, end)]
    while waiting:
        first, last = waiting.pop()
        tokens = count([text[first:last]])[0] - special
        if tokens <= limit:
            parts.append(_Piece(first, last, tokens))
            continue
        if last - first == 1:
            raise ValueError("one character has more tokens than a chunk may hold")
        middle = (first + last) // 2
        spaces = [m.start() for m in re.finditer(r"\s", text[first:last])]
        # The space nearest the middle. Without any, such as in Chinese, cut the word.
        cut = min((first + s for s in spaces), key=lambda s: abs(s - middle), default=middle)
        left, right = text[first:cut].rstrip(), text[cut:last].lstrip()
        # Last in, first out: add the right half first, so parts come out in order.
        waiting += [(last - len(right), last), (first, first + len(left))]
    return parts


def chunk_text(text: str, max_tokens: int, overlap: float, count: CountTokens) -> list[Chunk]:
    """Fills each chunk with whole sentences until the next one would not fit.

    `max_tokens` includes the model's special tokens. `overlap` is the largest share of a
    chunk that may repeat the end of the one before, in whole sentences.
    """
    special = count([""])[0]
    limit = max_tokens - special
    spans = split_sentences(text)
    counts = count([text[start:end] for start, end in spans]) if spans else []
    pieces: list[_Piece] = []
    for (start, end), tokens in zip(spans, counts, strict=True):
        if tokens - special <= limit:
            pieces.append(_Piece(start, end, tokens - special))
        else:
            pieces += _split_long(text, start, end, limit, count)

    chunks: list[Chunk] = []
    current: list[_Piece] = []

    def finish() -> None:
        start, end = current[0].start, current[-1].end
        chunks.append(Chunk(start, end, text[start:end]))

    for piece in pieces:
        if current and _total(current) + piece.tokens > limit:
            finish()
            current = _tail(current, int(max_tokens * overlap))
            while current and _total(current) + piece.tokens > limit:
                current.pop(0)
        current.append(piece)
    if current:
        finish()

    # Count the finished chunks again. The model would silently ignore anything extra, so
    # a mistake here must be an error.
    for chunk, tokens in zip(chunks, count([c.content for c in chunks]), strict=True):
        if tokens > max_tokens:
            raise ValueError(
                f"chunk at {chunk.start} has {tokens} tokens; the limit is {max_tokens}"
            )
    return chunks


def _total(pieces: list[_Piece]) -> int:
    return sum(piece.tokens for piece in pieces)


def _tail(pieces: list[_Piece], budget: int) -> list[_Piece]:
    """The last pieces that together stay within the budget."""
    tail: list[_Piece] = []
    for piece in reversed(pieces):
        budget -= piece.tokens
        if budget < 0:
            break
        tail.insert(0, piece)
    return tail
