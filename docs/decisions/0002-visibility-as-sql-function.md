# 0002: The visibility rule is one SQL function

Status: accepted, 2026-12-28

## Problem

Lists, search, answers, summaries and the agent all need the same answer to "who can
see this document?", from two codebases in two languages. If each wrote its own
check, they would drift apart and one would eventually leak.

## Options

1. **Check in application code.** The rule would exist in TypeScript and Python.
   Search would also have to filter after ranking, which can return too few results.
2. **A SQL function, `visible_documents(user_id)`, that queries join to.** Written
   once, usable from both languages, applied inside the query. A query that forgets
   the join is not protected.
3. **PostgreSQL row-level security.** The database applies the rule even when a query
   forgets it. The user must be set on every pooled connection, the worker needs a
   way around it, and hidden filters make queries harder to debug.

## Choice

Option 2.

## Tradeoffs

- Nothing in the database forces a query to use the function. Leak tests for each
  feature have to catch a missing join.
- Row-level security could be added later as a second layer, using the same rule.
