# Stage 3 exercise: claim a job

**Your task:** replace `CLAIM_SQL` in `apps/ai/sourcebound_ai/queue.py`. The comment
above it lists the rules. Ten Python tests fail until it is right, and uploads stay on
"Waiting" in the app.

```sh
npm run test:ai
```

## The idea

Several workers ask for work at the same moment, and each job must go to exactly one of
them. `for update skip locked` makes this safe: "lock the row I pick, and pretend rows
that someone else has locked are not there."

## The shape

One statement, with a `select` inside an `update`:

```sql
update jobs
set ______
where id = (
  select id
  from jobs
  where ______
  order by ______
  limit 1
  for update skip locked
)
returning ______
```

## Do it in three steps, testing after each

1. **The simple case.** Pick a `'queued'` job whose `run_at` has come. Set `status`,
   `locked_by`, `lease_expires_at` and `attempts`. For the deadline, use
   `now() + make_interval(secs => %(lease_seconds)s)`.
2. **Crash recovery.** Also accept a `'running'` job whose lease is in the past.
3. **The limit.** Only take jobs with attempts left. This must apply to both cases, so
   watch your brackets around `or`.

Write comments inside the SQL string with care: psycopg reads every `%` as the start of
a parameter, even in a comment.

## Try it for real

With `npm run dev` running, upload a file and watch it go from Waiting to Ready.

## Be ready to explain

- What happens with `for update` but without `skip locked`?
- Why does `finish_job` check `attempts` as well as the worker's name?
- A job can run twice if a worker is slow rather than dead. Why is that safe here?
