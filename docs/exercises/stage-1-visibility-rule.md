# Stage 1 exercise: the visibility rule

**Your task:** replace the body of `visible_documents` in
`db/migrations/0003_visibility.sql`. The rule is written in plain English at the
top of that file. Nine tests in `apps/api/test/visibility.test.ts` fail until it
is right.

## Work in this loop

```sh
npm run test:api
```

Tests build their own database from the migration files each time, so you can edit
and re-run freely. When all tests pass, update your development database:

```sh
npm run db:reset    # erases and rebuilds the local database
```

You need the reset because the migration runner refuses to continue when a file
that already ran has changed. That is fine here: nothing is committed or deployed.
Once a migration is shared, add a new one instead of editing the old one.

## Think it through first

1. The rule has two parts. Which one must hold for *every* visible document?
   Which one is a list of alternatives?
2. You need rows from `documents` and `workspace_members`. Which two columns
   connect a member row to both the document and the user?
3. If you mix `and` with `or`, where do the brackets go? What leaks if they are
   missing?
4. A document shared with three people has three rows in `document_grants`. If you
   join to that table, how many rows come back? What could you use to ask only
   "is there a matching row"?

<details>
<summary>Hint for question 4</summary>

Look up `exists (select 1 from ... where ...)`. It answers yes or no, so it can
never multiply rows.

</details>

## Before asking for a review

- Why does a removed uploader lose access, even though `uploaded_by` still names
  them?
- What would a workspace owner see if you deleted the line about owners from the
  comment? (Does the comment do anything?)
- `uploaded_by` can be null. What does `null = p_user_id` give, and is that safe?
