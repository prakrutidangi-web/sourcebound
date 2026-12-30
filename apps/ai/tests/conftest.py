"""Gives each test an empty database, built from the real migrations."""

from collections.abc import Callable, Iterator
from pathlib import Path
from uuid import UUID

import psycopg
import pytest

from sourcebound_ai.config import Settings
from sourcebound_ai.queue import Connection

MIGRATIONS = Path(__file__).parents[3] / "db" / "migrations"
TEST_DATABASE = "sourcebound_aitest"  # never the development database


@pytest.fixture(scope="session")
def database_url() -> str:
    development = str(Settings().database_url)
    with psycopg.connect(development, dbname="postgres", autocommit=True) as conn:
        conn.execute(f"drop database if exists {TEST_DATABASE} with (force)")
        conn.execute(f"create database {TEST_DATABASE}")
    url = psycopg.conninfo.make_conninfo(development, dbname=TEST_DATABASE)
    with psycopg.connect(url) as conn:
        for path in sorted(MIGRATIONS.glob("*.sql")):
            conn.execute(path.read_bytes())
    return url


@pytest.fixture
def connect(database_url: str) -> Iterator[Callable[[], Connection]]:
    """Opens connections, for tests that need several workers."""
    opened: list[Connection] = []

    def open_connection() -> Connection:
        conn = psycopg.connect(database_url, autocommit=True)
        opened.append(conn)
        return conn

    yield open_connection
    for conn in opened:
        conn.close()


@pytest.fixture
def conn(connect: Callable[[], Connection]) -> Connection:
    conn = connect()
    conn.execute("truncate workspaces, users cascade")
    return conn


@pytest.fixture
def add_document(conn: Connection) -> Callable[..., UUID]:
    """Adds an uploaded document with its queued job, as the API does."""

    def add(content: bytes = b"Hello", media_type: str = "text/plain") -> UUID:
        row = conn.execute(
            """
            with w as (insert into workspaces (name) values ('Test') returning id),
                 d as (insert into documents (workspace_id, title, visibility)
                       select id, 'Test', 'workspace' from w returning id)
            select id from d
            """
        ).fetchone()
        assert row is not None and isinstance(row[0], UUID)
        conn.execute(
            """
            insert into document_files (document_id, media_type, sha256, content)
            values (%s, %s, sha256(%s), %s)
            """,
            (row[0], media_type, content, content),
        )
        conn.execute(
            "insert into jobs (kind, document_id) values ('ingest_document', %s)", (row[0],)
        )
        return row[0]

    return add
