"""Processes one uploaded document."""

import logging
from uuid import UUID

from sourcebound_ai.chunking import Chunk, chunk_text
from sourcebound_ai.embedding import get_embedder, to_sql
from sourcebound_ai.extraction import ExtractedText, UnreadableFile, extract_text
from sourcebound_ai.queue import Connection, Job, fail_job, finish_job, renew_lease
from sourcebound_ai.search import CHUNK_OVERLAP, CHUNK_TOKENS

logger = logging.getLogger(__name__)

GAVE_UP = "Processing failed several times. Delete this document and upload it again."


def ingest_document(conn: Connection, job: Job, worker: str) -> None:
    """Makes a document readable and searchable. Always leaves the job finished or failed."""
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
        passages = _embed(conn, job, worker, extracted.content)
        if passages is None:
            logger.warning("job %s was taken over or deleted; stopping", job.id)
            return
        _save(conn, job, worker, document_id, extracted, passages)
    except UnreadableFile as error:
        _record_failure(conn, job, worker, document_id, str(error), retry=False)
    except Exception as error:
        logger.exception("job %s failed on attempt %s", job.id, job.attempts)
        _record_failure(conn, job, worker, document_id, repr(error), retry=True)


def _embed(conn: Connection, job: Job, worker: str, text: str) -> list[tuple[Chunk, str]] | None:
    """Every chunk with its vector, or None if this worker no longer holds the job."""
    embedder = get_embedder()
    chunks = chunk_text(text, CHUNK_TOKENS, CHUNK_OVERLAP, embedder.count_tokens)
    vectors = [""] * len(chunks)
    for positions, batch in embedder.embed_passages([chunk.content for chunk in chunks]):
        for position, vector in zip(positions, batch, strict=True):
            vectors[position] = to_sql(vector)
        # A very large file takes minutes, which is longer than one lease.
        if not renew_lease(conn, job, worker):
            return None
    return list(zip(chunks, vectors, strict=True))


def _lock_document(conn: Connection, document_id: UUID) -> None:
    # Deleting a document locks it before its jobs. Taking the locks in the same order
    # here means the two can wait for each other, but never deadlock.
    conn.execute("select 1 from documents where id = %s for update", (document_id,))


def _save(
    conn: Connection,
    job: Job,
    worker: str,
    document_id: UUID,
    extracted: ExtractedText,
    passages: list[tuple[Chunk, str]],
) -> None:
    """Saves the text and passages and finishes the job together, so none can exist alone."""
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
        # Replacing old passages here means a search sees all of the old ones or all of the
        # new ones, never a mixture.
        conn.execute("delete from chunks where document_id = %s", (document_id,))
        with conn.cursor() as cur:
            cur.executemany(
                """
                insert into chunks
                  (document_id, ordinal, start_char, end_char, content, embedding)
                values (%s, %s, %s, %s, %s, %s::vector)
                """,
                [
                    (document_id, ordinal, chunk.start, chunk.end, chunk.content, vector)
                    for ordinal, (chunk, vector) in enumerate(passages)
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
