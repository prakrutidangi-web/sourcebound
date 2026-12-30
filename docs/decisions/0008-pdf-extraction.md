# 0008: PDF text is extracted with pypdf, in a separate process

Status: accepted, 2026-12-30

## Problem

Uploaded PDFs are untrusted, and PDF parsers have a long history of security bugs.

## Options

1. **pypdf.** Pure Python, permissive licence. Slower, and can be weaker on complex
   layouts.
2. **pypdfium2.** Chrome's PDF engine: fast, with good text quality, but a large C++
   parser reading untrusted files.
3. **PyMuPDF.** Fast, with very good text quality. Its AGPL licence would put sharing
   conditions on this project.

## Choice

pypdf. It runs in a separate process with a 60 second limit, a memory limit (on Linux)
and no database address or keys in its environment.

## Tradeoffs

- Text quality limits everything built on it: search, answers and citations.
- Scanned PDFs contain no text and are rejected with an explanation.
- The separate process still has network and file access. A stricter sandbox would
  remove both.
