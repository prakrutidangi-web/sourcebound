import pytest

from sourcebound_ai.extraction import UnreadableFile, extract_text
from tests.pdfs import make_pdf

PDF = "application/pdf"


def test_text_positions_count_an_emoji_as_one_character() -> None:
    extracted = extract_text("Launch 🚀 day".encode(), "text/plain")
    assert extracted.content == "Launch 🚀 day"
    assert extracted.content[9:12] == "day"
    assert extracted.pages == []


def test_text_is_cleaned_before_positions_are_calculated() -> None:
    raw = b"\xef\xbb\xbfone\r\ntwo\rthree\x00"
    assert extract_text(raw, "text/markdown").content == "one\ntwo\nthree"


def test_joined_letters_become_searchable_before_positions_are_calculated() -> None:
    raw = "o\ufb04ine \ufb01eld, \ufb02ow, sta\ufb00, o\ufb03ce"
    content = extract_text(raw.encode(), "text/plain").content
    assert content == "offline field, flow, staff, office"
    assert content[8:13] == "field"


def test_pdf_pages_point_at_their_own_text() -> None:
    extracted = extract_text(make_pdf("First page", "", "Third page"), PDF)
    texts = [extracted.content[page.start : page.end] for page in extracted.pages]
    assert texts == ["First page", "", "Third page"]


@pytest.mark.parametrize(
    ("data", "media_type", "message"),
    [
        (b"caf\xe9", "text/plain", "not UTF-8"),
        (b" \n ", "text/plain", "empty"),
        (b"%PDF-1.7 not really", PDF, "damaged"),
        (make_pdf("Hello")[:300], PDF, "damaged"),
        (make_pdf(""), PDF, "No text was found"),
        (make_pdf("Secret", password="hunter2"), PDF, "password-protected"),  # noqa: S106
    ],
)
def test_unreadable_files_are_explained(data: bytes, media_type: str, message: str) -> None:
    with pytest.raises(UnreadableFile, match=message):
        extract_text(data, media_type)


def test_a_pdf_with_an_empty_password_opens() -> None:
    assert extract_text(make_pdf("Hello", password=""), PDF).content == "Hello"


def test_a_file_that_takes_too_long_is_stopped() -> None:
    with pytest.raises(UnreadableFile, match="too long"):
        extract_text(b"hello", "text/plain", timeout=0.001)


def test_the_parser_process_cannot_see_our_secrets(monkeypatch: pytest.MonkeyPatch) -> None:
    import subprocess

    seen: dict[str, str] = {}
    real_run = subprocess.run

    def spy(*args: object, **kwargs: object) -> object:
        env = kwargs["env"]
        assert isinstance(env, dict)
        seen.update(env)
        return real_run(*args, **kwargs)  # type: ignore[call-overload]

    monkeypatch.setattr("sourcebound_ai.extraction.subprocess.run", spy)
    extract_text(b"hello", "text/plain")
    assert set(seen) == {"PYTHONPATH", "PYTHONUTF8"}
