"""One Postgres server for the whole run, one database per test module.

Starting a container and replaying every migration costs several seconds, so both happen once: the schema is migrated into a template database, and each module that asks for `db_engine` gets its own copy of it. Modules never see each other's rows.
"""

import os
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import URL, create_engine, make_url, text
from testcontainers.community.postgres import PostgresContainer

SRC_DIR = Path(__file__).parent.parent.resolve()


@pytest.fixture(scope="session")
def postgres_server() -> Iterator[URL]:
    """URL of the maintenance database on a throwaway server."""
    # Nothing here has to survive a crash, so durability is switched off for speed
    postgres = PostgresContainer("postgres:16-alpine", driver="psycopg").with_command(
        "postgres -c fsync=off -c synchronous_commit=off -c full_page_writes=off"
    )
    with postgres:
        yield make_url(postgres.get_connection_url())


@contextmanager
def _database(server: URL, template: str | None = None) -> Iterator[URL]:
    """Create a uniquely named database, empty or copied from `template`, and drop it afterwards."""
    name = f"test_{uuid.uuid4().hex}"
    admin = create_engine(server, isolation_level="AUTOCOMMIT")
    clause = f' TEMPLATE "{template}"' if template else ""
    try:
        with admin.connect() as conn:
            conn.execute(text(f'CREATE DATABASE "{name}"{clause}'))
        try:
            yield server.set(database=name)
        finally:
            with admin.connect() as conn:
                conn.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
    finally:
        admin.dispose()


@pytest.fixture(scope="session")
def migrated_template(postgres_server: URL) -> Iterator[str]:
    """Name of a database holding the schema at head."""
    with _database(postgres_server) as url:
        db_url = url.render_as_string(hide_password=False)
        config = Config(str(SRC_DIR / "alembic.ini"))
        config.set_main_option("script_location", str(SRC_DIR / "migrations"))
        # migrations/env.py ignores the Config URL and reads this variable instead
        os.environ["TESTING_DATABASE_URL"] = db_url
        try:
            command.upgrade(config, "head")
        finally:
            os.environ.pop("TESTING_DATABASE_URL", None)
        yield url.database


@pytest.fixture(scope="module")
def db_engine(postgres_server: URL, migrated_template: str):
    """Engine on a fresh copy of the migrated schema, private to the requesting module."""
    with _database(postgres_server, migrated_template) as url:
        engine = create_engine(url)
        yield engine
        engine.dispose()


@pytest.fixture(scope="module")
def empty_database_url(postgres_server: URL) -> Iterator[str]:
    """URL of a database with nothing in it, for tests that run the migrations themselves."""
    with _database(postgres_server) as url:
        yield url.render_as_string(hide_password=False)
