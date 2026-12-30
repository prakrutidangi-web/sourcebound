"""The background job queue, stored in the PostgreSQL table `jobs`.

A worker *claims* a job, which gives it a lease: a deadline by which it must finish.
If the worker crashes, nobody clears the job, the lease runs out, and another worker
may claim it.
"""

from dataclasses import dataclass
from uuid import UUID

import psycopg
from psycopg.rows import class_row

# Longer than any step of a job (extraction stops after 60 seconds, and embedding renews
# the lease as it goes), so a lease only runs out when a worker has really died.
LEASE_SECONDS = 180

Connection = psycopg.Connection[tuple[object, ...]]


@dataclass(frozen=True)
class Job:
    id: int
    kind: str
    document_id: UUID | None
    attempts: int
    max_attempts: int


# Picks one job, marks it as ours, and returns it.
#
# A job can be claimed when it has attempts left AND one of these is true:
#   - it is 'queued' and its run_at time has come
#   - it is 'running' but its lease has run out (its worker died)
#
# Claiming must, in this one statement:
#   - pick the job with the earliest run_at, skipping rows other workers have locked
#   - set status = 'running', locked_by = the worker, and lease_expires_at
#   - add 1 to attempts
#   - return id, kind, document_id, attempts, max_attempts
#
# Parameters: %(worker)s and %(lease_seconds)s
CLAIM_SQL = """
    update jobs
    set status = 'running',
        locked_by = %(worker)s,
        attempts = attempts + 1,
        lease_expires_at = now() + make_interval(secs => %(lease_seconds)s)
    where id = (
        select id
        from jobs
        where attempts < max_attempts
          and (
            (status = 'queued' and run_at <= now())
            or (status = 'running' and lease_expires_at < now())
          )
        order by run_at
        limit 1
        for update skip locked
    )
    returning id, kind, document_id, attempts, max_attempts
"""


def claim_job(conn: Connection, worker: str, lease_seconds: int = LEASE_SECONDS) -> Job | None:
    with conn.cursor(row_factory=class_row(Job)) as cur:
        cur.execute(CLAIM_SQL, {"worker": worker, "lease_seconds": lease_seconds})
        return cur.fetchone()


def renew_lease(
    conn: Connection, job: Job, worker: str, lease_seconds: int = LEASE_SECONDS
) -> bool:
    """Extends the deadline of a long job. Returns False if this worker no longer holds it."""
    cur = conn.execute(
        """
        update jobs set lease_expires_at = now() + make_interval(secs => %s)
        where id = %s and status = 'running' and locked_by = %s and attempts = %s
        """,
        (lease_seconds, job.id, worker, job.attempts),
    )
    return cur.rowcount == 1


def finish_job(conn: Connection, job: Job, worker: str) -> bool:
    """Marks a job as done. Returns False if this worker no longer holds it.

    A slow worker can lose its lease while still running. Checking the worker and the
    attempt number stops it from overwriting the work of whoever took over. Callers
    must save their results in the same transaction, and undo them on False.
    """
    cur = conn.execute(
        """
        update jobs
        set status = 'succeeded', locked_by = null, lease_expires_at = null,
            last_error = null, finished_at = now()
        where id = %s and status = 'running' and locked_by = %s and attempts = %s
        """,
        (job.id, worker, job.attempts),
    )
    return cur.rowcount == 1


def retry_delay_seconds(attempts: int) -> int:
    """10, 20, 40, 80 seconds: gives a struggling service longer to recover each time."""
    return int(10 * 2 ** (attempts - 1))


def fail_job(conn: Connection, job: Job, worker: str, error: str, *, retry: bool) -> str | None:
    """Queues another attempt, or gives up.

    Returns the job's new status, or None if this worker no longer holds it.
    """
    status = "queued" if retry and job.attempts < job.max_attempts else "failed"
    cur = conn.execute(
        """
        update jobs
        set status = %(status)s::job_status, locked_by = null, lease_expires_at = null,
            last_error = %(error)s,
            run_at = case when %(status)s = 'queued'
                          then now() + make_interval(secs => %(delay)s) else run_at end,
            finished_at = case when %(status)s = 'failed' then now() end
        where id = %(id)s and status = 'running'
          and locked_by = %(worker)s and attempts = %(attempts)s
        """,
        {
            "status": status,
            "error": error[:2000],
            "delay": retry_delay_seconds(job.attempts),
            "id": job.id,
            "worker": worker,
            "attempts": job.attempts,
        },
    )
    return status if cur.rowcount == 1 else None


def fail_exhausted_jobs(conn: Connection) -> list[UUID]:
    """Gives up on jobs whose worker died on the last allowed attempt.

    Without a limit, a file that crashes the worker would crash it again forever.
    Returns the documents that were being processed.
    """
    cur = conn.execute(
        """
        update jobs
        set status = 'failed', locked_by = null, lease_expires_at = null,
            last_error = 'The worker stopped during the last attempt', finished_at = now()
        where status = 'running' and lease_expires_at < now() and attempts >= max_attempts
        returning document_id
        """
    )
    return [row[0] for row in cur.fetchall() if isinstance(row[0], UUID)]
