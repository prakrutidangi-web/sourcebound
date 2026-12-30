# 0009: The viewer shows original PDF pages

Status: accepted, 2026-12-30

## Problem

Readers need to check a citation against its source. For a PDF, should they see the
original pages or the text we extracted?

## Options

1. **Extracted text only.** Highlights are always exact, because citations use the same
   text. Layout, tables and images are lost.
2. **Original pages.** Readers see the real document. The server (pypdf) and the browser
   (pdf.js) read the text separately, so a cited passage has to be matched between them.

## Choice

Option 2, with the extracted text one click away. When a passage cannot be matched on
the page, the text view can still highlight it exactly.

An early check on one generated two-page PDF compared the two texts sentence by
sentence. Only 2 of 10 matched exactly, but all 10 matched once spaces were ignored.
One clean file is weak evidence, so matching still needs testing on real PDFs.

## Tradeoffs

- Highlighting on pages (stage 5) is more work and will sometimes fail.
- PDFs that rely on fonts they do not include may show wrong or missing characters.
- pdf.js adds about 135 KB (compressed) plus a 1.3 MB worker, loaded only for PDFs.
