"""The private AI service. Only the API may call it; browsers never do."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI, Request, Response
from psycopg_pool import AsyncConnectionPool, PoolTimeout

from sourcebound_ai.config import Settings

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = Settings()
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
