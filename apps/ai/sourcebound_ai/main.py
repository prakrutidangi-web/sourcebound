"""The private AI service. Only the API may call it; browsers never do."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import asdict
from uuid import UUID

import psycopg
from fastapi import FastAPI, Request, Response
from fastapi.concurrency import run_in_threadpool
from psycopg_pool import AsyncConnectionPool, PoolTimeout
from pydantic import BaseModel, Field

from sourcebound_ai.config import Settings
from sourcebound_ai.embedding import get_embedder, to_sql
from sourcebound_ai.search import search

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = Settings()
    get_embedder()  # load it now, so the first search is not slow
    async with AsyncConnectionPool(
        str(settings.database_url), min_size=1, max_size=10, open=False
    ) as pool:
        app.state.pool = pool
        yield


app = FastAPI(title="Sourcebound AI", lifespan=lifespan)


@app.get("/health")
async def health(request: Request, response: Response) -> dict[str, str]:
    pool: AsyncConnectionPool = request.app.state.pool
    try:
        async with pool.connection(timeout=1.5) as conn:
            await conn.execute("select 1")
    except (psycopg.Error, PoolTimeout):
        logger.exception("health check failed: database")
        response.status_code = 503
        return {"status": "unavailable"}
    return {"status": "ok"}


class SearchRequest(BaseModel):
    user_id: UUID  # the API takes this from the signed-in session, never from the browser
    workspace_id: UUID
    question: str = Field(min_length=1, max_length=2000)
    limit: int = Field(default=10, ge=1, le=50)


@app.post("/search")
async def search_passages(request: Request, body: SearchRequest) -> dict[str, object]:
    # The model keeps a processor core busy, so it runs outside the event loop.
    embedding = await run_in_threadpool(get_embedder().embed_query, body.question)
    pool: AsyncConnectionPool = request.app.state.pool
    async with pool.connection() as conn:
        passages = await search(
            conn,
            user_id=body.user_id,
            workspace_id=body.workspace_id,
            question=body.question,
            embedding=to_sql(embedding),
            limit=body.limit,
        )
    return {"results": [asdict(passage) for passage in passages]}
