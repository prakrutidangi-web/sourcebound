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

## Stage 2: accounts, workspaces and roles

**1. Why database sessions instead of JWTs?**
I wanted signing out to work immediately. A JWT stays valid until it expires unless
you also keep a list of cancelled tokens, and checking that list is a database read
anyway. My sessions are random tokens in an httpOnly cookie, and the database stores
only their hash. The cost is one indexed read per request.

**2. Why Argon2id for passwords but plain SHA-256 for session tokens?**
People choose guessable passwords, so each guess has to be slow and use a lot of
memory. A session token is 256 random bits. Nobody can guess that at any speed, so a
fast hash is enough, and it runs on every request.

**3. How does login rate limiting handle many requests at once?**
Each attempt is recorded as failed before counting. If I counted first, a burst of
parallel guesses would all see zero failures and all get through. There are three
limits: per email and address, per address, and a much higher one per email, because
a low limit per email would let a stranger lock someone out. One test sends 20
guesses at once and checks that at most 5 passwords are actually checked.

**4. Why does an outsider get 404 instead of 403?**
A 403 would confirm that the workspace exists. An outsider gets exactly the same
reply for a real workspace as for an invented ID. Members whose role is too weak get
403, since they already know it exists.

**5. How do you stop a workspace from losing its last owner?**
Member changes lock the workspace row, make the change, count the owners, and undo
everything if none are left. Without the lock, two owners leaving at the same moment
could each see the other as the remaining owner. A test runs exactly that race.
