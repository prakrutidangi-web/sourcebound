# Interview notes

## Stage 1: setup, schema and Docker

**1. How do you make sure restricted documents never leak?**
The rule lives in one SQL function, `visible_documents(user_id)`, and features join to
it inside their query. Filtering inside the query also means search ranks only
documents the person may see. The weak point is a query that forgets the join, which
is why each feature needs its own leak tests. Row-level security would be a stronger
backstop. I chose the function because it is easier to read, test and debug.

**2. Why do some tables use composite foreign keys?**
`document_grants` stores the workspace ID next to the document and user IDs, and both
foreign keys include it. So the database itself rejects sharing a document with
someone outside its workspace, even if the application has a bug. Removing a member
also deletes their grants automatically.

**3. Why does `answer_sources.document_id` have no foreign key?**
A saved answer is hidden when its reader can no longer see a document it used. With a
cascading foreign key, deleting that document would delete the record that it was
used, and the answer would become visible again. Leaving the key out keeps the
record. The cost is that some IDs point to documents that no longer exist.

**4. How do your migrations work, and why not use an ORM?**
They are numbered SQL files. A small runner applies each new file in a transaction
together with its history row, so a failure leaves nothing half-applied. An advisory
lock stops two runners from racing, and a checksum catches files edited after they
ran. Plain SQL gives direct use of pgvector, generated columns and partial indexes.
The cost is that I write row types by hand and have no automatic rollback scripts.

**5. Why is there no vector index yet?**
Without one, PostgreSQL compares the query with every candidate, which is exact. An
HNSW index is faster but approximate, and combined with a permission filter it can
return fewer results than requested. I want to measure whether exact search is too
slow before giving up accuracy.
