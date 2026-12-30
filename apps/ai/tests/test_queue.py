from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

import psycopg

from sourcebound_ai.queue import (
    Connection,
    Job,
    claim_job,
    fail_exhausted_jobs,
    fail_job,
    finish_job,
    retry_delay_seconds,
)

AddDocument = Callable[..., UUID]


def job_row(conn: Connection, document_id: UUID) -> dict[str, object]:
    with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
        row = cur.execute(
            """
            select *, extract(epoch from lease_expires_at - now()) as lease_left,
                   extract(epoch from run_at - now()) as wait
            from jobs where document_id = %s
            """,
            (document_id,),
        ).fetchone()
    assert row is not None
    return row


def set_running(
    conn: Connection, document_id: UUID, *, worker: str = "a", attempts: int = 1, lease: int = 60
) -> Job:
    """Puts a job in the state a claim would, without using claim_job."""
    row = conn.execute(
        """
        update jobs set status = 'running', locked_by = %s, attempts = %s,
               lease_expires_at = now() + make_interval(secs => %s)
        where document_id = %s returning id, max_attempts
        """,
        (worker, attempts, lease, document_id),
    ).fetchone()
    assert row is not None and isinstance(row[0], int) and isinstance(row[1], int)
    return Job(row[0], "ingest_document", document_id, attempts, row[1])


class TestClaim:
    def test_marks_the_job_as_ours(self, conn: Connection, add_document: AddDocument) -> None:
        document_id = add_document()
        job = claim_job(conn, "worker-a", lease_seconds=60)
        assert job is not None
        assert (job.document_id, job.kind, job.attempts) == (document_id, "ingest_document", 1)
        row = job_row(conn, document_id)
        assert (row["status"], row["locked_by"], row["attempts"]) == ("running", "worker-a", 1)
        assert 50 < float(str(row["lease_left"])) <= 60

    def test_takes_the_job_that_was_due_first(
        self, conn: Connection, add_document: AddDocument
    ) -> None:
        newer, older = add_document(), add_document()
        conn.execute(
            "update jobs set run_at = now() - interval '1 hour' where document_id = %s", (older,)
        )
        claimed = [claim_job(conn, "a"), claim_job(conn, "a"), claim_job(conn, "a")]
        assert [job and job.document_id for job in claimed] == [older, newer, None]

    def test_waits_until_a_job_is_due(self, conn: Connection, add_document: AddDocument) -> None:
        document_id = add_document()
        conn.execute("update jobs set run_at = now() + interval '1 minute'")
        assert claim_job(conn, "a") is None
        conn.execute("update jobs set run_at = now()")
        job = claim_job(conn, "a")
        assert job is not None and job.document_id == document_id

    def test_skips_a_job_another_worker_is_claiming(
        self, conn: Connection, connect: Callable[[], Connection], add_document: AddDocument
    ) -> None:
        add_document(), add_document()
        other = connect()
        other.execute("set lock_timeout = '500ms'")  # fail instead of waiting forever
        with conn.transaction():  # the first claim is not committed yet
            first = claim_job(conn, "a")
            second = claim_job(other, "b")
        assert first is not None and second is not None
        assert first.id != second.id

    def test_gives_each_job_to_exactly_one_worker(
        self, connect: Callable[[], Connection], add_document: AddDocument
    ) -> None:
        expected = {add_document() for _ in range(40)}

        def work(number: int) -> list[UUID | None]:
            mine, connection = [], connect()
            while job := claim_job(connection, f"worker-{number}"):
                mine.append(job.document_id)
            return mine

        with ThreadPoolExecutor(8) as pool:
            claimed = [d for batch in pool.map(work, range(8)) for d in batch]
        assert len(claimed) == 40
        assert set(claimed) == expected

    def test_leaves_a_job_alone_while_its_lease_lasts(
        self, conn: Connection, add_document: AddDocument
    ) -> None:
        document_id = add_document()
        set_running(conn, document_id, lease=60)
        assert claim_job(conn, "b") is None
        set_running(conn, document_id, lease=-1)
        assert claim_job(conn, "b") is not None

    def test_takes_over_after_a_crash_and_counts_the_attempt(
        self, conn: Connection, add_document: AddDocument
    ) -> None:
        document_id = add_document()
        set_running(conn, document_id, worker="crashed", attempts=2, lease=-1)
        job = claim_job(conn, "b")
        assert job is not None and job.attempts == 3
        assert job_row(conn, document_id)["locked_by"] == "b"

    def test_never_exceeds_the_attempt_limit(
        self, conn: Connection, add_document: AddDocument
    ) -> None:
        document_id = add_document()
        set_running(conn, document_id, attempts=5, lease=-1)
        assert claim_job(conn, "b") is None
        set_running(conn, document_id, attempts=4, lease=-1)
        assert claim_job(conn, "b") is not None

    def test_ignores_finished_jobs(self, conn: Connection, add_document: AddDocument) -> None:
        done, waiting = add_document(), add_document()
        assert finish_job(conn, set_running(conn, done), "a")
        job = claim_job(conn, "b")
        assert job is not None and job.document_id == waiting
        assert claim_job(conn, "b") is None


def test_a_worker_that_lost_its_lease_cannot_finish_or_fail_the_job(
    conn: Connection, add_document: AddDocument
) -> None:
    document_id = add_document()
    slow = set_running(conn, document_id, worker="slow", attempts=1)
    current = set_running(conn, document_id, worker="new", attempts=2)
    assert finish_job(conn, slow, "slow") is False
    assert fail_job(conn, slow, "slow", "too late", retry=True) is None
    assert job_row(conn, document_id)["locked_by"] == "new"
    assert finish_job(conn, current, "new") is True


def test_failures_wait_longer_each_time_then_stop(
    conn: Connection, add_document: AddDocument
) -> None:
    assert [retry_delay_seconds(n) for n in (1, 2, 3, 4)] == [10, 20, 40, 80]
    document_id = add_document()
    job = set_running(conn, document_id, attempts=3)
    assert fail_job(conn, job, "a", "oops", retry=True) == "queued"
    assert 35 < float(str(job_row(conn, document_id)["wait"])) <= 40
    job = set_running(conn, document_id, attempts=5)
    assert fail_job(conn, job, "a", "oops", retry=True) == "failed"


def test_gives_up_on_a_job_whose_worker_died_on_the_last_attempt(
    conn: Connection, add_document: AddDocument
) -> None:
    last, not_last = add_document(), add_document()
    set_running(conn, last, attempts=5, lease=-1)
    set_running(conn, not_last, attempts=4, lease=-1)
    assert fail_exhausted_jobs(conn) == [last]
    assert job_row(conn, last)["status"] == "failed"
    assert job_row(conn, not_last)["status"] == "running"
