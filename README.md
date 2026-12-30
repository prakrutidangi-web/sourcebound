# Sourcebound

A team knowledge workspace where every AI answer links to the exact passage that
supports it.

**Status: in development.** Accounts, workspaces, uploads, background processing and
the document viewer are built. Search is in progress. AI features are not built yet.

## Run it locally

You need Docker, Node.js 26 and [uv](https://docs.astral.sh/uv/). uv installs
Python 3.12 if it is missing.

```sh
cp .env.example .env     # then change the password in both places
npm install
(cd apps/ai && uv sync)
npm run setup:model      # downloads the 133 MB embedding model, once
docker compose up -d --wait db
npm run db:migrate
npm run dev              # http://127.0.0.1:5180
```

Or run everything in containers:

```sh
docker compose --profile app up --build
```

Both ways use ports 5180 and 4100, so run one at a time.

## Commands

| Command | What it does |
|---|---|
| `npm test` | API and AI tests, against a real PostgreSQL database |
| `npm run typecheck` | TypeScript and mypy |
| `npm run lint` | ESLint, Prettier and Ruff |
| `npm run documents:reprocess` | Rebuilds the searchable passages of every document |
| `npm run db:migrate` | Applies new migrations |
| `npm run db:reset` | **Erases** and rebuilds the local database |

## Layout

| Path | Contents |
|---|---|
| `apps/web` | React interface |
| `apps/api` | Express API, the only service browsers can reach |
| `apps/ai` | Private Python service, and the background worker |
| `experiments` | Search evaluation, kept apart from the app |
| `db/migrations` | Plain SQL migrations |
| `docs/decisions` | Decision records |
| `docs/threat-model.md` | What could go wrong, and what is done about it |
