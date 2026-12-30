"""Queues every document to be processed again: `npm run documents:reprocess`.

Needed after a change to extraction, chunk size or the embedding model. Documents stay
readable and searchable until their new passages replace the old ones.
"""

import psycopg

from sourcebound_ai.config import Settings
from sourcebound_ai.queue import Connection


def queue_all(conn: Connection) -> int:
    # The unique index on unfinished jobs makes this skip documents already in the queue.
    cur = conn.execute(
        """
        insert into jobs (kind, document_id)
        select 'ingest_document', id from documents where status <> 'failed'
        on conflict do nothing
        """
    )
    return cur.rowcount


if __name__ == "__main__":
    with psycopg.connect(str(Settings().database_url)) as connection:
        print(f"Queued {queue_all(connection)} documents. A running worker will process them.")
