from collections.abc import Callable
from uuid import UUID

import pytest

from sourcebound_ai import ingestion
from sourcebound_ai.extraction import ExtractedText
from sourcebound_ai.ingestion import GAVE_UP, ingest_document
from sourcebound_ai.queue import Connection, renew_lease
from sourcebound_ai.reprocess import queue_all
from sourcebound_ai.worker import run_once
from tests.pdfs import make_pdf
from tests.test_queue import job_row, set_running

AddDocument = Callable[..., UUID]


def document(conn: Connection, document_id: UUID) -> tuple[object, ...] | None:
    return conn.execute(
        "select status::text, error_message from documents where id = %s", (document_id,)
    ).fetchone()


def saved_text(conn: Connection, document_id: UUID) -> object:
    row = conn.execute(
        "select content from document_texts where document_id = %s", (document_id,)
    ).fetchone()
    return row and row[0]


def test_saves_text_and_pages(conn: Connection, add_document: AddDocument) -> None:
    document_id = add_document(make_pdf("Page one", "Page two"), "application/pdf")
    ingest_document(conn, set_running(conn, document_id), "a")
    assert document(conn, document_id) == ("ready", None)
    assert job_row(conn, document_id)["status"] == "succeeded"
    # PostgreSQL must cut the text at the same positions Python calculated.
    pages = conn.execute(
        """
        select substring(t.content from p.start_char + 1 for p.end_char - p.start_char)
        from document_pages p join document_texts t using (document_id)
        where document_id = %s order by page_number
        """,
        (document_id,),
    ).fetchall()
    assert pages == [("Page one",), ("Page two",)]


def test_saves_searchable_passages_that_match_the_text(
    conn: Connection, add_document: AddDocument
) -> None:
    document_id = add_document(("Launch 🚀 day is Monday. " * 100).encode())
    ingest_document(conn, set_running(conn, document_id), "a")
    rows = conn.execute(
        """
        select c.content = substring(t.content from c.start_char + 1
                                     for c.end_char - c.start_char),
               round(vector_norm(c.embedding)::numeric, 3) = 1
        from chunks c join document_texts t using (document_id) where document_id = %s
        """,
        (document_id,),
    ).fetchall()
    assert len(rows) > 1
    assert set(rows) == {(True, True)}


def test_processing_again_replaces_the_old_passages(
    conn: Connection, add_document: AddDocument
) -> None:
    document_id = add_document(b"One passage.")
    assert run_once(conn, "a")
    assert (queue_all(conn), queue_all(conn)) == (1, 0)  # never queued twice
    assert run_once(conn, "a")
    rows = conn.execute("select content from chunks where document_id = %s", (document_id,))
    assert rows.fetchall() == [("One passage.",)]


def test_a_long_job_renews_its_lease_while_embedding(
    conn: Connection, add_document: AddDocument
) -> None:
    document_id = add_document(b"Hello.")
    job = set_running(conn, document_id, worker="a", lease=1)
    assert renew_lease(conn, job, "a") is True
    assert float(str(job_row(conn, document_id)["lease_left"])) > 100
    assert renew_lease(conn, job, "someone else") is False


def test_an_unreadable_file_fails_at_once_with_the_reason(
    conn: Connection, add_document: AddDocument
) -> None:
    document_id = add_document(b"caf\xe9")
    ingest_document(conn, set_running(conn, document_id, attempts=1), "a")
    status = document(conn, document_id)
    assert status is not None and status[0] == "failed" and "UTF-8" in str(status[1])
    assert job_row(conn, document_id)["status"] == "failed"


def test_a_temporary_problem_is_retried_and_its_details_stay_internal(
    conn: Connection, add_document: AddDocument, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*_: object) -> ExtractedText:
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr(ingestion, "extract_text", broken)
    document_id = add_document()
    ingest_document(conn, set_running(conn, document_id, attempts=1), "a")
    assert document(conn, document_id) == ("pending", None)
    assert job_row(conn, document_id)["status"] == "queued"

    ingest_document(conn, set_running(conn, document_id, attempts=5), "a")
    assert document(conn, document_id) == ("failed", GAVE_UP)
    assert "secret internal detail" in str(job_row(conn, document_id)["last_error"])


def test_results_are_discarded_when_another_worker_took_over(
    conn: Connection, add_document: AddDocument, monkeypatch: pytest.MonkeyPatch
) -> None:
    document_id = add_document()
    slow = set_running(conn, document_id, worker="slow", attempts=1)

    def taken_over_meanwhile(*_: object) -> ExtractedText:
        set_running(conn, document_id, worker="new", attempts=2)
        return ExtractedText("stale", [])

    monkeypatch.setattr(ingestion, "extract_text", taken_over_meanwhile)
    ingest_document(conn, slow, "slow")
    assert saved_text(conn, document_id) is None
    assert job_row(conn, document_id)["locked_by"] == "new"


def test_a_document_deleted_during_processing_stays_deleted(
    conn: Connection, add_document: AddDocument, monkeypatch: pytest.MonkeyPatch
) -> None:
    document_id = add_document()
    job = set_running(conn, document_id)

    def deleted_meanwhile(*_: object) -> ExtractedText:
        conn.execute("delete from documents where id = %s", (document_id,))
        return ExtractedText("gone", [])

    monkeypatch.setattr(ingestion, "extract_text", deleted_meanwhile)
    ingest_document(conn, job, "a")
    assert document(conn, document_id) is None
    assert saved_text(conn, document_id) is None


def test_the_worker_recovers_a_crashed_job_from_start_to_finish(
    conn: Connection, add_document: AddDocument
) -> None:
    document_id = add_document(b"Recovered")
    set_running(conn, document_id, worker="crashed", attempts=1, lease=-1)
    assert run_once(conn, "b") is True
    assert saved_text(conn, document_id) == "Recovered"
    assert run_once(conn, "b") is False


def test_the_worker_reports_a_file_that_keeps_crashing_it(
    conn: Connection, add_document: AddDocument
) -> None:
    document_id = add_document()
    set_running(conn, document_id, worker="crashed", attempts=5, lease=-1)
    assert run_once(conn, "b") is False
    assert document(conn, document_id) == ("failed", GAVE_UP)
