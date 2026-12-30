"""The background worker: `python -m sourcebound_ai.worker`.

Any number can run at once. They share work through the jobs table and never talk to
each other.
"""

import logging
import os
import signal
import socket
import threading
import uuid

import psycopg

from sourcebound_ai.config import Settings
from sourcebound_ai.embedding import get_embedder
from sourcebound_ai.ingestion import GAVE_UP, ingest_document, mark_document_failed
from sourcebound_ai.queue import Connection, claim_job, fail_exhausted_jobs

logger = logging.getLogger(__name__)

POLL_SECONDS = 1.0


def run_once(conn: Connection, worker: str) -> bool:
    """Does at most one job. Returns False when there was nothing to do."""
    with conn.transaction():
        for document_id in fail_exhausted_jobs(conn):
            mark_document_failed(conn, document_id, GAVE_UP)

    job = claim_job(conn, worker)
    if job is None:
        return False
    logger.info("job %s (%s), attempt %s", job.id, job.kind, job.attempts)
    if job.kind != "ingest_document":
        raise NotImplementedError(f"no handler for {job.kind} jobs yet")
    ingest_document(conn, job, worker)
    return True


def run(database_url: str, stop: threading.Event) -> None:
    # Unique even if two containers share a host name and process number.
    worker = f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"
    logger.info("worker %s started", worker)
    while not stop.is_set():
        try:
            # autocommit: each statement saves at once, except inside conn.transaction().
            # A claim must be visible to other workers before the slow work starts.
            with psycopg.connect(database_url, autocommit=True) as conn:
                while not stop.is_set():
                    if not run_once(conn, worker):
                        stop.wait(POLL_SECONDS)
        except psycopg.OperationalError as error:
            # An unfinished job stays 'running' until its lease expires, then is retried.
            logger.warning("database connection lost, reconnecting: %s", error)
            stop.wait(5)
    logger.info("worker %s stopped", worker)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    get_embedder()  # stop now with a clear message if the model is missing
    stop = threading.Event()
    # On a normal shutdown, finish the current job and take no more.
    for signum in (signal.SIGTERM, signal.SIGINT):
        signal.signal(signum, lambda *_: stop.set())
    run(str(Settings().database_url), stop)


if __name__ == "__main__":
    main()
