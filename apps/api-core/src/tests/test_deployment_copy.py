"""What tools/deployment-clean-copy.sql takes out of a copy of the database before another deployment starts on it."""

import re
from pathlib import Path

import pytest
from sqlalchemy import text

from app.helpers.database import metadata

SQL = (Path(__file__).parents[4] / "tools/deployment-clean-copy.sql").read_text()
COMMANDS = re.sub(r"--.*", "", SQL)

#: Nobody can sign in or act elsewhere with these
HARMLESS = {"users.hashed_password", "users.password_changed_at"}
SECRET = re.compile(r"secret|token|password|credential|api_key|private_key")
STATE = {"status", "state"}
#: Of things that no worker takes up again by itself
AT_REST = {
    "auto_label_images.state",  # Waits for its run, which is stopped
    "class_suggestions.state",
    "image_quality_metrics.status",  # Waits for a job, which is cancelled
    "jobs.status",
    "predictions.state",
    "tasks.status",
}


def test_every_secret_of_the_database_is_taken_out():
    """A new one has to be added to the SQL, or to HARMLESS with a reason."""
    for table in metadata.sorted_tables:
        for column in table.columns:
            name = f"{table.name}.{column.name}"
            if not SECRET.search(column.name) or name in HARMLESS:
                continue
            is_emptied = re.search(rf"UPDATE {table.name} SET {column.name} = (NULL|'')", COMMANDS)
            assert is_emptied or f"DELETE FROM {table.name};" in COMMANDS, name


def test_everything_that_can_be_under_way_is_stopped():
    for table in metadata.sorted_tables:
        for column in table.columns:
            name = f"{table.name}.{column.name}"
            if column.name in STATE and name not in AT_REST:
                assert re.search(rf"UPDATE {table.name} SET {column.name} = '", COMMANDS), name


def test_the_sql_fits_the_tables(db_engine):
    with db_engine.begin() as conn:
        for command in filter(str.strip, COMMANDS.split(";")):
            conn.execute(text(command))
        conn.rollback()


@pytest.mark.parametrize("table", ["exports", "quality_jobs", "dataset_versions"])
def test_it_leaves_what_is_finished(table):
    where = re.search(rf"UPDATE {table} SET .*? WHERE (.*?);", COMMANDS).group(1)
    assert "completed" not in where and "frozen" not in where
