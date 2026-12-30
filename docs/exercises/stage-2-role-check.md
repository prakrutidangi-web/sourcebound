# Stage 2 exercise: the role check

**Your task:** write `requireRole` in `apps/api/src/workspaces/roles.ts`. The comment
above it says what it must do. Nine tests in `apps/api/test/workspaces.test.ts` fail
until it is right.

```sh
npm run test:api
```

## What you have

| Tool | What it gives you |
|---|---|
| `req.params.workspaceId` | The workspace in the URL (already checked to be a valid ID) |
| `currentUser(res).id` | The signed-in user. Import it from `../auth/sessions.ts` |
| `pool.query<{ role: Role }>(sql, [a, b])` | Runs SQL. `$1` and `$2` stand for `a` and `b` |
| `ROLES` | `['viewer', 'editor', 'owner']`, weakest first |
| `notFound()` | A 404 error to throw. Import it from `../errors.ts` |
| `new HttpError(403, 'message')` | Any other error to throw |

Remove the leading underscores from the parameter names as you start using them, and
make the inner function `async` so you can `await` the query.

## Do it in three steps, testing after each

1. **Look up the role.** Which table holds it? You need one row, for this workspace
   *and* this user. If there is no row, throw `notFound()`.
2. **Compare.** `role < minimum` compares strings alphabetically, and "editor" comes
   before "owner" and "viewer". What does the order of `ROLES` give you instead?
3. **Let them through.** Save the role with `setCurrentRole`, then call `next()`.

## Be ready to explain

- Why do outsiders get 404 rather than 403?
- Why read the role from the database on every request, instead of saving it in the
  session at sign-in?
- What could go wrong if the user ID came from the request body?
