"""Turns text into vectors with bge-small-en-v1.5, on this machine.

See docs/decisions/0012. Get the model with `npm run setup:model`, which runs
`python -m sourcebound_ai.embedding`.
"""

import hashlib
import shutil
import urllib.request
from collections.abc import Iterator, Sequence
from functools import cache
from pathlib import Path

import numpy as np
import numpy.typing as npt
import onnxruntime  # type: ignore[import-untyped]
from tokenizers import Tokenizer

MODEL_FOLDER = Path(__file__).parents[1] / "models" / "bge-small-en-v1.5"
REVISION = "5c38ec7c405ec4b44b94cc5a9bb96e735b38267a"
SOURCE = f"https://huggingface.co/BAAI/bge-small-en-v1.5/resolve/{REVISION}/"
# Local name: (path at the source, SHA-256). A changed file is refused.
FILES = {
    "onnx_model.onnx": (
        "onnx/model.onnx",
        "828e1496d7fabb79cfa4dcd84fa38625c0d3d21da474a00f08db0f559940cf35",
    ),
    "tokenizer.json": (
        "tokenizer.json",
        "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66",
    ),
}

MAX_TOKENS = 512  # including the two special tokens; the model cannot read more
BATCH_SIZE = 16
# The model's authors recommend this for questions, and nothing for passages.
QUERY_PREFIX = "Represent this sentence for searching relevant passages: "

Vectors = npt.NDArray[np.float32]


class Embedder:
    def __init__(self, folder: Path = MODEL_FOLDER) -> None:
        if not all((folder / name).exists() for name in FILES):
            raise RuntimeError("The embedding model is missing. Run `npm run setup:model`.")
        self._tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json")).compile()
        self._model = onnxruntime.InferenceSession(
            folder / "onnx_model.onnx", providers=["CPUExecutionProvider"]
        )

    def _encode(self, texts: Sequence[str]) -> list[list[int]]:
        # encode_special_tokens: if a document contains the characters "[SEP]", read them
        # as ordinary text and not as the model's own separator.
        encodings = self._tokenizer.encode_batch(
            list(texts), encode_special_tokens=True, truncation=None, padding=None
        )
        return [encoding.ids for encoding in encodings]

    def count_tokens(self, texts: Sequence[str]) -> list[int]:
        """Tokens in each text, including the two special ones."""
        return [len(ids) for ids in self._encode(texts)]

    def embed_passages(self, texts: Sequence[str]) -> Iterator[tuple[list[int], Vectors]]:
        """Yields batches as (positions in `texts`, vectors), so callers can do other work
        in between. Texts of similar length go together, since each batch is padded to its
        longest."""
        encoded = self._encode(texts)
        order = sorted(range(len(texts)), key=lambda i: len(encoded[i]))
        for first in range(0, len(order), BATCH_SIZE):
            positions = order[first : first + BATCH_SIZE]
            yield positions, self._run([encoded[i] for i in positions])

    def embed_query(self, question: str) -> npt.NDArray[np.float32]:
        # Passages must fit, but a very long question is simply cut.
        ids = self._encode([QUERY_PREFIX + question])[0]
        if len(ids) > MAX_TOKENS:
            ids = [*ids[: MAX_TOKENS - 1], ids[-1]]  # keep the closing special token
        vector: npt.NDArray[np.float32] = self._run([ids])[0]
        return vector

    def _run(self, batch: list[list[int]]) -> Vectors:
        longest = max(len(ids) for ids in batch)
        if longest > MAX_TOKENS:
            raise ValueError(f"text has {longest} tokens; the model reads {MAX_TOKENS}")
        ids = np.zeros((len(batch), longest), dtype=np.int64)
        mask = np.zeros_like(ids)
        for row, tokens in enumerate(batch):
            ids[row, : len(tokens)] = tokens
            mask[row, : len(tokens)] = 1
        (hidden,) = self._model.run(
            None,
            {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)},
        )
        # This model's meaning is in its first token. Length 1 makes cosine similarity
        # a simple product.
        first = hidden[:, 0]
        vectors: Vectors = first / np.linalg.norm(first, axis=1, keepdims=True)
        return vectors


@cache
def get_embedder() -> Embedder:
    """Loads the model once per process, the first time it is needed."""
    return Embedder()


def to_sql(vector: npt.NDArray[np.float32]) -> str:
    """The text form that PostgreSQL's vector type reads."""
    return "[" + ",".join(map(str, vector.tolist())) + "]"


def _sha256(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def download_model(folder: Path = MODEL_FOLDER) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for name, (source, expected) in FILES.items():
        path = folder / name
        if path.exists() and _sha256(path) == expected:
            print(f"{name}: already here")
            continue
        partial = path.with_suffix(".partial")
        with (
            urllib.request.urlopen(SOURCE + source, timeout=60) as response,  # noqa: S310 - fixed https address
            partial.open("wb") as file,
        ):
            shutil.copyfileobj(response, file)
        if (actual := _sha256(partial)) != expected:
            partial.unlink()
            raise RuntimeError(f"{name} is not the expected file (SHA-256 {actual})")
        partial.rename(path)
        print(f"{name}: downloaded")


if __name__ == "__main__":
    download_model()
