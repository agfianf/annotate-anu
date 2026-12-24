"""An answer that says "saved" must only leave the server once the row is committed."""

import pytest
from fastapi.routing import iter_route_contexts
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from app.dependencies.database import get_async_transaction_conn
from app.models.export import saved_filters
from tests.api_support import asgi_client, make_world


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


async def _count(engine, table) -> int:
    async with engine.connect() as conn:
        return await conn.scalar(select(func.count()).select_from(table))


async def test_a_write_is_visible_to_others_before_the_answer_is_sent(engine):
    world = await make_world(engine)
    seen = []

    async def look(status):
        seen.append((status, await _count(engine, saved_filters)))

    async with asgi_client(engine, world, look) as client:
        response = await client.post(
            f"{world.url}/saved-filters", json={"name": "mine", "filter_config": {}}
        )
    assert response.status_code == 200, response.text
    assert seen == [(200, 1)]


async def test_a_failed_commit_is_reported_as_a_failure(engine, monkeypatch):
    world = await make_world(engine)
    before = await _count(engine, saved_filters)

    async def refuse(self):
        raise RuntimeError("disk full")

    monkeypatch.setattr(AsyncConnection, "commit", refuse)
    async with asgi_client(engine, world) as client:
        response = await client.post(
            f"{world.url}/saved-filters", json={"name": "lost", "filter_config": {}}
        )
    monkeypatch.undo()
    assert response.status_code == 500
    assert await _count(engine, saved_filters) == before


def test_every_write_route_commits_before_answering():
    from app.main import app

    late = set()

    def walk(dependant, route):
        for sub in dependant.dependencies:
            if sub.call is get_async_transaction_conn and sub.scope != "function":
                late.add(route.endpoint.__module__.rsplit(".", 1)[-1])
            walk(sub, route)

    routes = [r for r in iter_route_contexts(app.routes) if getattr(r, "dependant", None)]
    assert len(routes) > 100
    for route in routes:
        walk(route.dependant, route)
    assert not late
