import subprocess
import sys

import numpy as np

from sourcebound_ai.embedding import MAX_TOKENS, get_embedder


def test_text_that_looks_like_a_special_token_is_read_as_text() -> None:
    assert get_embedder().count_tokens(["", "[SEP]"]) == [2, 5]


def test_vectors_have_length_one_and_batching_does_not_change_them() -> None:
    embedder = get_embedder()
    texts = ["Short.", "A much longer sentence about keeping vaccines cold. " * 5]
    together = np.zeros((2, 384), dtype=np.float32)
    for positions, vectors in embedder.embed_passages(texts):
        together[positions] = vectors
    alone = np.concatenate([v for text in texts for _, v in embedder.embed_passages([text])])
    np.testing.assert_allclose(np.linalg.norm(together, axis=1), 1, rtol=1e-5)
    np.testing.assert_allclose(together, alone, atol=1e-5)


def test_a_question_is_closer_to_a_passage_with_the_same_meaning() -> None:
    embedder = get_embedder()
    question = embedder.embed_query("How do I get my money back?")
    ((positions, vectors),) = embedder.embed_passages(
        ["Refunds are paid within five days.", "The office has a bicycle shed."]
    )
    scores = dict(zip(positions, vectors @ question, strict=True))
    assert scores[0] > scores[1]


def test_a_very_long_question_is_cut_and_not_an_error() -> None:
    assert get_embedder().embed_query("word " * (MAX_TOKENS * 2)).shape == (384,)


def test_the_model_library_cannot_report_usage() -> None:
    # A fresh process, because the setting only counts before the library is imported.
    script = """
import sys, sourcebound_ai, os
assert "onnxruntime" not in sys.modules
assert os.environ["ORT_DISABLE_TELEMETRY"] == "1"
"""
    subprocess.run([sys.executable, "-c", script], check=True)  # noqa: S603 - fixed command
