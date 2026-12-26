"""One Postgres server for the whole run, one database per test module.

Starting a container and replaying every migration costs several seconds, so both happen once: the schema is migrated into a template database, and each module that asks for `db_engine` gets its own copy of it. Modules never see each other's rows.

The server is the first of these that is there: the one named in TEST_DATABASE_SERVER_URL, the one of `make test-db-up`, or a throwaway container. The first two keep the template between runs. Under pytest-xdist all workers share one server.
"""

import hashlib
import os
import tempfile
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import URL, create_engine, make_url, text
from sqlalchemy.exc import OperationalError
from testcontainers.community.postgres import PostgresContainer

from app.config import settings

SRC_DIR = Path(__file__).parent.parent.resolve()

#: What `make test-db-up` starts (docker/docker-compose.test.yml)
LOCAL_SERVER = (
    "postgresql+psycopg://annotateanu_test:annotateanu_test@127.0.0.1:18715/annotateanu_test"
)

#: Guards the template database, which every worker asks for at the same moment
TEMPLATE_LOCK = 88421

#: Databases of a run that was killed are dropped by a later run once they are this old
LEFTOVER_SECONDS = 3 * 60 * 60

# The rest of this block has to happen before a test module imports the application, parts of which read their settings while they load.

# Hashing is slow on purpose. The number of rounds is part of a hash, so this changes nothing for the stored hashes that test_dependency_compat.py verifies.
settings.BCRYPT_ROUNDS = 4

# Nothing listens on port 1. The real name of the queue does not exist outside of the compose network, and looking for it takes up to 20 seconds.
settings.REDIS_URL = settings.CELERY_BROKER_URL = settings.CELERY_RESULT_BACKEND = (
    "redis://127.0.0.1:1/0"
)
from app.tasks.main import celery_app  # noqa: E402

# By default it tries for ten seconds to reach the place for results
celery_app.conf.result_backend_transport_options = {"retry_policy": {"max_retries": 0}}

try:
    settings.SHARE_THUMBNAIL_CACHE_DIR.mkdir(parents=True, exist_ok=True)
except OSError:
    # A host without /data. The tests need no environment, so it goes somewhere temporary.
    settings.SHARE_THUMBNAIL_CACHE_DIR = Path(tempfile.mkdtemp(prefix="thumbnails-"))


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """Mark what needs a database, so that `-m "not db"` runs without one. The slow ones go first, so that no worker starts one when the others are done."""
    items.sort(key=lambda item: item.get_closest_marker("slow") is None)
    for item in items:
        if "postgres_server" in getattr(item, "fixturenames", ()):
            item.add_marker(pytest.mark.db)


def _running_server() -> str | None:
    """A server that is there already."""
    if named := os.environ.get("TEST_DATABASE_SERVER_URL"):
        return make_url(named).set(drivername="postgresql+psycopg").render_as_string(False)
    engine = create_engine(LOCAL_SERVER, connect_args={"connect_timeout": 2})
    try:
        with engine.connect():
            return LOCAL_SERVER
    except OperationalError:
        return None
    finally:
        engine.dispose()


@contextmanager
def _server() -> Iterator[str]:
    if running := _running_server():
        yield running
        return
    # Nothing here has to survive a crash, so it is in memory and durability is switched off
    postgres = (
        PostgresContainer("postgres:16-alpine", driver="psycopg")
        .with_command(
            "postgres -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=400"
        )
        .with_tmpfs_mount("/var/lib/postgresql/data")
    )
    with postgres:
        yield postgres.get_connection_url()


class _SharedServer:
    """Under xdist: the server is started once, before the first worker, and every worker is told where it is."""

    def __init__(self) -> None:
        self._context = None
        self._url = ""

    @pytest.hookimpl(optionalhook=True)
    def pytest_configure_node(self, node) -> None:
        if self._context is None:
            self._context = _server()
            self._url = self._context.__enter__()
        node.workerinput["postgres_server"] = self._url

    def pytest_unconfigure(self) -> None:
        if self._context is not None:
            self._context.__exit__(None, None, None)


def pytest_configure(config: pytest.Config) -> None:
    if not hasattr(config, "workerinput"):
        config.pluginmanager.register(_SharedServer())


@pytest.fixture(scope="session")
def postgres_server(request: pytest.FixtureRequest) -> Iterator[URL]:
    """URL of the maintenance database."""
    if shared := getattr(request.config, "workerinput", {}).get("postgres_server"):
        yield make_url(shared)
        return
    with _server() as url:
        yield make_url(url)


@contextmanager
def _database(server: URL, template: str | None = None) -> Iterator[URL]:
    """Create a uniquely named database, empty or copied from `template`, and drop it afterwards."""
    name = f"test_{int(time.time())}_{uuid.uuid4().hex}"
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


def _migrate(url: URL) -> None:
    config = Config(str(SRC_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(SRC_DIR / "migrations"))
    # migrations/env.py ignores the Config URL and reads this variable instead
    os.environ["TESTING_DATABASE_URL"] = url.render_as_string(hide_password=False)
    try:
        command.upgrade(config, "head")
    finally:
        os.environ.pop("TESTING_DATABASE_URL", None)


def _schema_version() -> str:
    """Changes with every change to a migration, so a template is never out of date."""
    digest = hashlib.sha256()
    for path in sorted((SRC_DIR / "migrations").rglob("*.py")):
        digest.update(path.name.encode() + b"\0" + path.read_bytes() + b"\0")
    return digest.hexdigest()[:16]


@pytest.fixture(scope="session")
def migrated_template(postgres_server: URL) -> Iterator[str]:
    """Name of a database holding the schema at head."""
    name = f"template_{_schema_version()}"
    admin = create_engine(postgres_server, isolation_level="AUTOCOMMIT")
    exists = text("SELECT 1 FROM pg_database WHERE datname = :name")
    try:
        with admin.connect() as conn:
            # Held until the connection closes. The other workers wait here and then find the template
            conn.execute(text("SELECT pg_advisory_lock(:key)"), {"key": TEMPLATE_LOCK})
            for (left,) in conn.execute(
                # Only names that _database and this fixture make: the server may hold databases of somebody else
                text(
                    "SELECT datname FROM pg_database WHERE datname ~ '^test_[0-9]{10}_[0-9a-f]{32}$' AND split_part(datname, '_', 2)::bigint < :before"
                ),
                {"before": int(time.time()) - LEFTOVER_SECONDS},
            ).all():
                conn.execute(text(f'DROP DATABASE IF EXISTS "{left}" WITH (FORCE)'))
            if not conn.scalar(exists, {"name": name}):
                # It gets its name when it is complete, so a run that stops half-way leaves no broken template
                draft = f"test_{int(time.time())}_{uuid.uuid4().hex}"
                conn.execute(text(f'CREATE DATABASE "{draft}"'))
                _migrate(postgres_server.set(database=draft))
                conn.execute(text(f'ALTER DATABASE "{draft}" RENAME TO "{name}"'))
            conn.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": TEMPLATE_LOCK})
    finally:
        admin.dispose()
    yield name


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
