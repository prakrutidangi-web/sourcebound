# 0012: Search uses bge-small-en-v1.5 on ONNX Runtime

Status: accepted, 2026-12-30

## Problem

Vector search needs a model that turns text into numbers. It should be free, run on a
laptop, and not send documents to another company.

## Options

1. **A hosted embedding API.** Often stronger, but it costs money per use, needs a key
   and sends private documents elsewhere.
2. **A larger local model.** May find more, but is slower and uses more memory.
3. **`BAAI/bge-small-en-v1.5`.** 384 numbers per passage, MIT licence, a 133 MB file.

## Choice

Option 3, run with ONNX Runtime, which avoids installing PyTorch. The model is pinned to
revision `5c38ec7c405ec4b44b94cc5a9bb96e735b38267a` and the file's SHA-256 is
`828e1496d7fabb79cfa4dcd84fa38625c0d3d21da474a00f08db0f559940cf35`.

ONNX Runtime reports usage to Microsoft by default. `sourcebound_ai/__init__.py` turns
that off before the library loads.

## Tradeoffs

- English only.
- It reads at most 512 tokens, including two special ones, which caps the chunk size.
- Its vocabulary has gaps. An emoji becomes "unknown", so vector search ignores it.
- Changing the model later means processing every document again.
