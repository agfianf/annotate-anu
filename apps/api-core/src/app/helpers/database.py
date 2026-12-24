"""Database engine and metadata configuration for PostgreSQL."""

from time import monotonic

from pydantic_core import from_json
from sqlalchemy import MetaData, create_engine, event, exc, make_url
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.config import settings

# Naming convention for constraints (PostgreSQL)
naming_convention = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

metadata = MetaData(naming_convention=naming_convention)

#: A pooled connection that has been idle for longer than this is tested before it is handed out.
IDLE_SECONDS_BEFORE_PING = 5.0


def _ping_idle_connections(engine: AsyncEngine) -> None:
    """Replace a dead pooled connection before a request gets it, without testing the ones just used.

    `pool_pre_ping=True` tests on every checkout, which costs three round trips (BEGIN, an empty statement, ROLLBACK) in front of every request. A connection breaks while it sits idle, across a database restart or a dropped network link, so only idle ones are worth asking.
    """
    pool = engine.sync_engine.pool

    @event.listens_for(pool, "checkin")
    def remember_return(_dbapi_connection, record):
        record.info["returned_at"] = monotonic()

    @event.listens_for(pool, "checkout")
    def ping_if_idle(dbapi_connection, record, _proxy):
        returned_at = record.info.get("returned_at")
        if returned_at is None or monotonic() - returned_at < IDLE_SECONDS_BEFORE_PING:
            return
        try:
            engine.dialect.do_ping(dbapi_connection)
        except Exception as error:
            # The pool reacts to this error by opening a new connection and trying again
            raise exc.DisconnectionError() from error


def get_async_engine() -> AsyncEngine:
    """Create and configure async PostgreSQL database engine.

    Debug mode logs every statement. The values that go with it stay out of the log and out of error messages, because the tokens of registered models and password hashes are among them.

    Returns
    -------
    AsyncEngine
        Configured async database engine using asyncpg
    """
    # Compiling a statement to machine code takes Postgres longer than running the ones here: up to 2 of 5 seconds for the counts beside the gallery. An address without a driver gets psycopg, which takes settings in another form.
    uses_asyncpg = make_url(settings.DATABASE_URL).drivername == "postgresql+asyncpg"
    connect_args = (
        {"server_settings": {"jit": "off"}} if uses_asyncpg else {"options": "-c jit=off"}
    )
    engine = create_async_engine(
        settings.DATABASE_URL,
        echo=settings.API_CORE_DEBUG,
        hide_parameters=True,
        json_deserializer=from_json,
        connect_args=connect_args,
        pool_size=20,
        max_overflow=30,
        pool_timeout=10,
        pool_recycle=1800,
    )
    _ping_idle_connections(engine)
    return engine


def get_sync_engine():
    """Create sync engine for Alembic migrations.

    Returns
    -------
    Engine
        Sync database engine using psycopg 3
    """
    return create_engine(
        settings.DATABASE_URL_SYNC,
        echo=settings.API_CORE_DEBUG,
        hide_parameters=True,
    )
