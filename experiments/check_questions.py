"""Checks my-questions/questions.toml. Run with `npm run eval:check-questions`."""

import re
import sys
import tomllib
from collections import Counter
from pathlib import Path
from typing import Any

from sourcebound_ai.extraction import UnreadableFile, clean, extract_text

FOLDER = Path(__file__).parent / "my-questions"
MEDIA_TYPES = {
    ".pdf": "application/pdf",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".txt": "text/plain",
}
WANTED = {True: 30, False: 10}  # answerable, unanswerable


def without_spaces(text: str) -> str:
    return re.sub(r"\s+", "", text)


def read_documents(folder: Path) -> tuple[dict[str, str], list[str]]:
    """Reads documents exactly as the app does. Returns their text, and any problems."""
    texts, problems = {}, []
    for path in sorted(folder.iterdir()):
        if path.name == "SOURCES.md" or path.name.startswith("."):
            continue
        media_type = MEDIA_TYPES.get(path.suffix.lower())
        if media_type is None:
            problems.append(f"{path.name}: use PDF, Markdown or text files")
            continue
        try:
            text = extract_text(path.read_bytes(), media_type).content
        except UnreadableFile as error:
            problems.append(f"{path.name}: {error}")
            continue
        texts[path.name] = without_spaces(text)
    return texts, problems


def check_question(question: dict[str, Any], texts: dict[str, str]) -> list[str]:
    problems = []
    if not str(question.get("question", "")).strip():
        problems.append("has no question")
    evidence = question.get("evidence", [])
    if not question.get("answerable", True):
        if evidence or question.get("answer"):
            problems.append("is marked unanswerable but has an answer or evidence")
        return problems

    if not str(question.get("answer", "")).strip():
        problems.append("has no answer")
    if not evidence:
        problems.append("has no evidence")
    for item in evidence:
        # Text copied from a PDF can contain joined letters, so clean it like the document.
        document, quote = item.get("document", ""), without_spaces(clean(item.get("quote", "")))
        if document not in texts:
            problems.append(f"names a document that could not be read: {document!r}")
        elif len(quote) < 20:
            problems.append("has a quote that is too short to identify a passage")
        elif (count := texts[document].count(quote)) != 1:
            found = "was not found" if count == 0 else f"appears {count} times"
            problems.append(f"has a quote that {found} in {document}: {item['quote'][:60]!r}")
    return problems


def main() -> int:
    questions = tomllib.loads((FOLDER / "questions.toml").read_text("utf-8")).get("question", [])
    texts, problems = read_documents(FOLDER / "documents")

    ids = Counter(question.get("id") for question in questions)
    problems += [f"id {name!r} is used {count} times" for name, count in ids.items() if count > 1]
    for question in questions:
        problems += [
            f"{question.get('id', '(no id)')} {p}" for p in check_question(question, texts)
        ]

    counts = Counter(bool(question.get("answerable", True)) for question in questions)
    print(f"{len(texts)} documents")
    print(f"{counts[True]} of {WANTED[True]} questions with answers")
    print(f"{counts[False]} of {WANTED[False]} questions without answers")
    for problem in problems:
        print(f"  problem: {problem}")
    finished = not problems and counts == WANTED
    print("Ready." if finished else "Not finished yet.")
    return 0 if finished else 1


if __name__ == "__main__":
    sys.exit(main())
