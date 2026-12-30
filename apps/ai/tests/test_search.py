"""Who can find what. These use the real queries, embedding model and database."""

from dataclasses import dataclass
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from sourcebound_ai.embedding import get_embedder, to_sql
from sourcebound_ai.main import app
from sourcebound_ai.queue import Connection
from sourcebound_ai.search import DETAILS_SQL, KEYWORD_SQL, VECTOR_SQL

QUESTION = "What is the secret launch code?"


def insert(conn: Connection, sql: str, *values: object) -> UUID:
    row = conn.execute(sql, values).fetchone()
    assert row is not None and isinstance(row[0], UUID)
    return row[0]


def add_user(conn: Connection, *workspaces: UUID) -> UUID:
    user = insert(
        conn,
        """
        insert into users (email, display_name, password_hash)
        values (gen_random_uuid() || '@example.test', 'Test', 'x') returning id
        """,
    )
    for workspace in workspaces:
        conn.execute(
            "insert into workspace_members (workspace_id, user_id, role) values (%s, %s, 'viewer')",
            (workspace, user),
        )
    return user


def add_workspace(conn: Connection) -> UUID:
    return insert(conn, "insert into workspaces (name) values ('Test') returning id")


def add_passage(
    conn: Connection, workspace: UUID, content: str, visibility: str = "workspace"
) -> tuple[UUID, int]:
    """A document with one passage. Returns the document's and the passage's ids."""
    document = insert(
        conn,
        """
        insert into documents (workspace_id, title, visibility, status)
        values (%s, 'Test', %s::document_visibility, 'ready') returning id
        """,
        workspace,
        visibility,
    )
    ((_, vectors),) = get_embedder().embed_passages([content])
    row = conn.execute(
        """
        insert into chunks (document_id, ordinal, start_char, end_char, content, embedding)
        values (%s, 0, 0, %s, %s, %s::vector) returning id
        """,
        (document, len(content), content, to_sql(vectors[0])),
    ).fetchone()
    assert row is not None and isinstance(row[0], int)
    return document, row[0]


def found(
    conn: Connection, user: UUID, workspace: UUID, question: str = QUESTION
) -> list[set[int]]:
    """What the keyword search and the vector search each return."""
    scope = {"user_id": user, "workspace_id": workspace, "limit": 50}
    embedding = to_sql(get_embedder().embed_query(question))
    keyword = conn.execute(KEYWORD_SQL, {**scope, "question": question, "normalisation": 0})
    vector = conn.execute(VECTOR_SQL, {**scope, "embedding": embedding})
    return [{int(str(row[0])) for row in cur.fetchall()} for cur in (keyword, vector)]


@dataclass
class Scene:
    workspace: UUID
    member: UUID
    document: UUID
    secret: int


@pytest.fixture
def scene(conn: Connection) -> Scene:
    """A restricted passage that answers the question, and a member it is not shared with."""
    workspace = add_workspace(conn)
    document, secret = add_passage(conn, workspace, "The secret launch code is 4417.", "restricted")
    return Scene(workspace, add_user(conn, workspace), document, secret)


class TestPermissions:
    def test_a_restricted_passage_is_not_found_until_it_is_shared(
        self, conn: Connection, scene: Scene
    ) -> None:
        assert found(conn, scene.member, scene.workspace) == [set(), set()]
        conn.execute(
            "insert into document_grants (document_id, workspace_id, user_id) values (%s, %s, %s)",
            (scene.document, scene.workspace, scene.member),
        )
        assert found(conn, scene.member, scene.workspace) == [{scene.secret}, {scene.secret}]

    def test_outsiders_and_former_members_find_nothing(
        self, conn: Connection, scene: Scene
    ) -> None:
        _, shared = add_passage(conn, scene.workspace, "The launch code is public.")
        assert found(conn, scene.member, scene.workspace) == [{shared}, {shared}]
        assert found(conn, add_user(conn), scene.workspace) == [set(), set()]
        conn.execute("delete from workspace_members where user_id = %s", (scene.member,))
        assert found(conn, scene.member, scene.workspace) == [set(), set()]

    def test_searching_one_workspace_never_returns_another(
        self, conn: Connection, scene: Scene
    ) -> None:
        other = add_workspace(conn)
        add_passage(conn, other, "Another launch code.")
        both = add_user(conn, scene.workspace, other)
        assert found(conn, both, scene.workspace) == [set(), set()]

    def test_the_final_lookup_checks_permission_again(self, conn: Connection, scene: Scene) -> None:
        params = {
            "user_id": scene.member,
            "workspace_id": scene.workspace,
            "ids": [scene.secret],
        }
        assert conn.execute(DETAILS_SQL, params).fetchall() == []
        _, elsewhere = add_passage(conn, add_workspace(conn), "Another launch code.")
        conn.execute(
            """
            insert into workspace_members (workspace_id, user_id, role)
            select d.workspace_id, %s, 'viewer'
            from chunks c join documents d on d.id = c.document_id where c.id = %s
            """,
            (scene.member, elsewhere),
        )
        assert conn.execute(DETAILS_SQL, {**params, "ids": [elsewhere]}).fetchall() == []

    def test_hidden_passages_do_not_use_up_places_in_the_results(
        self, conn: Connection, scene: Scene
    ) -> None:
        for _ in range(3):
            add_passage(conn, scene.workspace, "secret launch code", "restricted")
        _, visible = add_passage(conn, scene.workspace, "The launch is on Monday.")
        scope = {"user_id": scene.member, "workspace_id": scene.workspace, "limit": 1}
        rows = conn.execute(KEYWORD_SQL, {**scope, "question": QUESTION, "normalisation": 0})
        assert [row[0] for row in rows.fetchall()] == [visible]


class TestKeywordQuery:
    @pytest.mark.parametrize(
        ("question", "expected"),
        [
            ("How long do keys last?", "'key' | 'last' | 'long'"),
            ("the of and", ""),
            ("", ""),
            # Search symbols and quotes in a question are only text.
            ("cats & !dogs | (birds) :*", "'bird' | 'cat' | 'dog'"),
            (r"O'Brien's \ path", "'brien' | 'o' | 'path'"),
        ],
    )
    def test_matches_any_word(self, conn: Connection, question: str, expected: str) -> None:
        row = conn.execute("select any_word_query(%s)::text", (question,)).fetchone()
        assert row == (expected,)

    def test_a_passage_does_not_need_every_word(self, conn: Connection) -> None:
        workspace = add_workspace(conn)
        _, passage = add_passage(conn, workspace, "Keys expire after 180 days.")
        keyword, _ = found(conn, add_user(conn, workspace), workspace, "When do API keys expire?")
        assert keyword == {passage}


def test_the_search_endpoint_returns_passages_with_their_position_and_page(
    conn: Connection, database_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    workspace = add_workspace(conn)
    add_passage(conn, workspace, "The office has a bicycle shed.")
    document, _ = add_passage(conn, workspace, "Refunds are paid within five days.")
    conn.execute("insert into document_pages values (%s, 1, 0, 34)", (document,))
    monkeypatch.setenv("DATABASE_URL", database_url)
    with TestClient(app) as client:
        response = client.post(
            "/search",
            json={
                "user_id": str(add_user(conn, workspace)),
                "workspace_id": str(workspace),
                "question": "How fast are refunds paid?",
            },
        )
    assert response.status_code == 200
    first, second = response.json()["results"]
    assert first["document_id"] == str(document)
    assert (first["start_char"], first["end_char"], first["page"]) == (0, 34, 1)
    assert first["content"] == "Refunds are paid within five days."
    assert second["page"] is None
