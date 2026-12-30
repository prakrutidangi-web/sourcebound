"""Processes one uploaded document."""

import logging
from uuid import UUID

from sourcebound_ai.extraction import ExtractedText, UnreadableFile, extract_text
from sourcebound_ai.queue import Connection, Job, fail_job, finish_job

logger = logging.getLogger(__name__)

GAVE_UP = "Processing failed several times. Delete this document and upload it again."


def ingest_document(conn: Connection, job: Job, worker: str) -> None:
    """Extracts and saves a document's text. Always leaves the job finished or failed."""
    document_id = job.document_id
    if document_id is None:
        raise ValueError(f"job {job.id} has no document")
    try:
        row = conn.execute(
            """
            select f.content, f.media_type
            from document_files f join documents d on d.id = f.document_id
            where d.id = %s
            """,
            (document_id,),
        ).fetchone()
        if row is None:
            return  # the document was deleted, and its job with it
        conn.execute("update documents set status = 'processing' where id = %s", (document_id,))
        data, media_type = row
        extracted = extract_text(bytes(data), str(media_type))  # type: ignore[call-overload]
        _save(conn, job, worker, document_id, extracted)
    except UnreadableFile as error:
        _record_failure(conn, job, worker, document_id, str(error), retry=False)
    except Exception as error:
        logger.exception("job %s failed on attempt %s", job.id, job.attempts)
        _record_failure(conn, job, worker, document_id, repr(error), retry=True)


def _lock_document(conn: Connection, document_id: UUID) -> None:
    # Deleting a document locks it before its jobs. Taking the locks in the same order
    # here means the two can wait for each other, but never deadlock.
    conn.execute("select 1 from documents where id = %s for update", (document_id,))


def _save(
    conn: Connection, job: Job, worker: str, document_id: UUID, extracted: ExtractedText
) -> None:
    """Saves the text and finishes the job together, so neither can exist alone."""
    with conn.transaction():
        _lock_document(conn, document_id)
        if not finish_job(conn, job, worker):
            logger.warning("job %s was taken over or deleted; discarding results", job.id)
            return
        conn.execute("delete from document_pages where document_id = %s", (document_id,))
        conn.execute(
            """
            insert into document_texts (document_id, content) values (%s, %s)
            on conflict (document_id) do update set content = excluded.content
            """,
            (document_id, extracted.content),
        )
        with conn.cursor() as cur:
            cur.executemany(
                """
                insert into document_pages (document_id, page_number, start_char, end_char)
                values (%s, %s, %s, %s)
                """,
                [
                    (document_id, number, page.start, page.end)
                    for number, page in enumerate(extracted.pages, start=1)
                ],
            )
        conn.execute(
            "update documents set status = 'ready', error_message = null where id = %s",
            (document_id,),
        )


def _record_failure(
    conn: Connection, job: Job, worker: str, document_id: UUID, error: str, *, retry: bool
) -> None:
    with conn.transaction():
        _lock_document(conn, document_id)
        status = fail_job(conn, job, worker, error, retry=retry)
        if status == "queued":
            conn.execute("update documents set status = 'pending' where id = %s", (document_id,))
        elif status == "failed":
            # Internal details stay in jobs.last_error. People see a plain explanation.
            mark_document_failed(conn, document_id, GAVE_UP if retry else error)


def mark_document_failed(conn: Connection, document_id: UUID, message: str) -> None:
    conn.execute(
        "update documents set status = 'failed', error_message = %s where id = %s",
        (message, document_id),
    )
