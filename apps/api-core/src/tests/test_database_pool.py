"""The pool has to survive a database restart without testing every connection it hands out."""

import pytest
from sqlalchemy import text

from app.config import settings
from app.helpers import database


@pytest.fixture
async def engine(db_engine, monkeypatch):
    url = db_engine.url.set(drivername="postgresql+asyncpg")
    monkeypatch.setattr(settings, "DATABASE_URL", url.render_as_string(hide_password=False))
    engine = database.get_async_engine()
    yield engine
    await engine.dispose()


async def _server_pid(engine) -> int:
    async with engine.connect() as conn:
        return await conn.scalar(text("SELECT pg_backend_pid()"))


async def test_a_connection_that_died_while_idle_is_replaced(engine, db_engine, monkeypatch):
    monkeypatch.setattr(database, "IDLE_SECONDS_BEFORE_PING", 0)
    first = await _server_pid(engine)
    assert await _server_pid(engine) == first
    with db_engine.connect() as admin:
        admin.execute(text("SELECT pg_terminate_backend(:pid)"), {"pid": first})
    assert await _server_pid(engine) != first


async def test_a_connection_just_used_is_not_tested(engine, monkeypatch):
    pings = []
    monkeypatch.setattr(engine.dialect, "do_ping", lambda conn: pings.append(conn) or True)
    await _server_pid(engine)
    await _server_pid(engine)
    assert pings == []
    monkeypatch.setattr(database, "IDLE_SECONDS_BEFORE_PING", 0)
    await _server_pid(engine)
    assert len(pings) == 1
