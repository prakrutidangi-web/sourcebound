"""Turns an uploaded file into plain text.

Uploads are untrusted, so parsing runs in a separate process that has a time limit and
none of our secrets. If a file makes the parser hang or crash, only that process is
affected.

Run as `python -m sourcebound_ai.extraction <media type>`, it reads a file from
standard input and writes JSON to standard output.
"""

import io
import json
import subprocess
import sys
from dataclasses import dataclass

TIMEOUT_SECONDS = 60
MEMORY_LIMIT_BYTES = 1024 * 1024 * 1024  # applies on Linux, so in our containers
MAX_PAGES = 2_000
MAX_CHARS = 10 * 1024 * 1024  # a text file of the largest allowed size still fits


class UnreadableFile(Exception):
    """This file will never work, so there is no point in retrying.

    The message is shown to the person who uploaded it.
    """


@dataclass(frozen=True)
class Page:
    start: int
    end: int


@dataclass(frozen=True)
class ExtractedText:
    """`pages` holds positions in `content`. It is empty for files without pages."""

    content: str
    pages: list[Page]


def extract_text(data: bytes, media_type: str, timeout: float = TIMEOUT_SECONDS) -> ExtractedText:
    """Extracts text in a separate process."""
    try:
        result = subprocess.run(  # noqa: S603 - fixed command, and media_type is one we stored
            [sys.executable, "-m", "sourcebound_ai.extraction", media_type],
            input=data,
            capture_output=True,
            timeout=timeout,
            env={"PYTHONPATH": ":".join(p for p in sys.path if p), "PYTHONUTF8": "1"},
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise UnreadableFile("This file took too long to read.") from None

    if result.returncode != 0:
        # Not a problem we recognised, so perhaps a temporary one, such as low memory.
        detail = result.stderr.decode(errors="replace")[-500:]
        raise RuntimeError(f"extraction exited with {result.returncode}: {detail}")
    output = json.loads(result.stdout)
    if "error" in output:
        raise UnreadableFile(output["error"])
    return ExtractedText(output["content"], [Page(*page) for page in output["pages"]])


# ---- Everything below runs inside the separate process ----

# Many PDFs store pairs such as "fi" as one joined character. Searching for "offline"
# would then miss a page that visibly contains it.
LIGATURES = str.maketrans(
    {
        "\ufb00": "ff",
        "\ufb01": "fi",
        "\ufb02": "fl",
        "\ufb03": "ffi",
        "\ufb04": "ffl",
        "\ufb05": "st",
        "\ufb06": "st",
    }
)


def clean(text: str) -> str:
    """Makes text safe to store. Must run before any position is calculated."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\x00", "")  # PostgreSQL cannot store this character
    text = text.translate(LIGATURES)
    # Broken PDFs can produce half of a surrogate pair, which is not valid text.
    return text.encode("utf-8", errors="replace").decode("utf-8")


def read_text(data: bytes) -> ExtractedText:
    try:
        text = data.decode("utf-8-sig")  # also drops the invisible marker some editors add
    except UnicodeDecodeError:
        raise UnreadableFile("This file is not UTF-8 text. Save it as UTF-8 and retry.") from None
    return ExtractedText(clean(text), [])


def read_pdf(data: bytes) -> ExtractedText:
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError

    try:
        reader = PdfReader(io.BytesIO(data))
        # Some PDFs are encrypted with an empty password and open normally.
        if reader.is_encrypted and not reader.decrypt(""):
            raise UnreadableFile("This PDF is password-protected. Remove the password and retry.")
        if len(reader.pages) > MAX_PAGES:
            raise UnreadableFile(f"This PDF has more than {MAX_PAGES:,} pages.")
        texts = [clean(page.extract_text()).strip() for page in reader.pages]
    except (PyPdfError, ValueError, KeyError, TypeError, AttributeError, IndexError):
        # pypdf raises ordinary Python errors for some kinds of damage.
        raise UnreadableFile("This PDF is damaged and could not be read.") from None

    content = ""
    pages = []
    for text in texts:
        if content:
            content += "\n\n"
        pages.append(Page(len(content), len(content) + len(text)))
        content += text
    return ExtractedText(content, pages)


def extract_here(data: bytes, media_type: str) -> ExtractedText:
    extracted = read_pdf(data) if media_type == "application/pdf" else read_text(data)
    if not extracted.content.strip():
        raise UnreadableFile(
            "No text was found. Scanned pages are images, which are not supported yet."
            if media_type == "application/pdf"
            else "This file is empty."
        )
    if len(extracted.content) > MAX_CHARS:
        raise UnreadableFile(f"This file has more than {MAX_CHARS:,} characters.")
    return extracted


def main() -> None:
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_LIMIT_BYTES, MEMORY_LIMIT_BYTES))
    try:
        extracted = extract_here(sys.stdin.buffer.read(), sys.argv[1])
        output = {
            "content": extracted.content,
            "pages": [(page.start, page.end) for page in extracted.pages],
        }
    except UnreadableFile as error:
        output = {"error": str(error)}
    json.dump(output, sys.stdout)


if __name__ == "__main__":
    main()
