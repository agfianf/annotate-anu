"""Test Alembic migrations against a real Postgres.

This module tests that all migrations can be applied to a fresh PostgreSQL
database and verifies the final schema is correct.
"""

import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, inspect, text

# Get absolute path to src directory
SRC_DIR = Path(__file__).parent.parent.resolve()
ALEMBIC_INI = SRC_DIR / "alembic.ini"
MIGRATIONS_DIR = SRC_DIR / "migrations"


@pytest.fixture(scope="module")
def db_engine(empty_database_url):
    """Engine on a database that starts empty, unlike the shared migrated one."""
    engine = create_engine(empty_database_url)
    yield engine
    engine.dispose()


@pytest.fixture(scope="module")
def alembic_config(empty_database_url):
    """Create Alembic config pointing to test database."""
    # Set env var for migrations/env.py to use
    os.environ["TESTING_DATABASE_URL"] = empty_database_url

    config = Config(str(ALEMBIC_INI))
    config.set_main_option("sqlalchemy.url", empty_database_url)
    # Override script_location to use absolute path
    config.set_main_option("script_location", str(MIGRATIONS_DIR))

    yield config

    # Cleanup
    os.environ.pop("TESTING_DATABASE_URL", None)


@pytest.fixture(scope="module", autouse=True)
def migrated(alembic_config):
    """All migrations applied from scratch, so that each test can run first or alone in a process."""
    command.upgrade(alembic_config, "head")


class TestMigrations:
    """Test suite for Alembic migrations."""

    def test_upgrade_head(self, alembic_config, db_engine):
        """Test that all migrations can be applied from scratch."""
        # Compare against whatever alembic currently calls head rather than a
        # hardcoded revision, so adding a migration does not break this test.
        expected = ScriptDirectory.from_config(alembic_config).get_current_head()

        with db_engine.connect() as conn:
            result = conn.execute(text("SELECT version_num FROM alembic_version"))
            version = result.scalar()
            assert version == expected, f"Expected version {expected}, got {version}"

    def test_registered_models_table_exists(self, db_engine):
        """Verify registered_models table was created with correct structure."""
        inspector = inspect(db_engine)

        # Check table exists
        tables = inspector.get_table_names()
        assert "registered_models" in tables, "registered_models table not found"

        # Check columns
        columns = {col["name"]: col for col in inspector.get_columns("registered_models")}
        expected_columns = [
            "id",
            "name",
            "endpoint_url",
            "auth_token",
            "capabilities",
            "endpoint_config",
            "description",
            "is_active",
            "is_healthy",
            "last_health_check",
            "created_at",
            "updated_at",
        ]
        for col_name in expected_columns:
            assert col_name in columns, f"Column {col_name} not found in registered_models"

        # Check id is primary key with correct type
        assert "VARCHAR" in str(columns["id"]["type"]).upper()

        # Check indexes
        indexes = inspector.get_indexes("registered_models")
        index_names = [idx["name"] for idx in indexes]
        assert "ix_registered_models_name" in index_names, "Missing index ix_registered_models_name"
        assert "ix_registered_models_is_active" in index_names, (
            "Missing index ix_registered_models_is_active"
        )

    def test_projects_allowed_model_ids_column(self, db_engine):
        """Verify allowed_model_ids column was added to projects table."""
        inspector = inspect(db_engine)

        # Check projects table exists
        tables = inspector.get_table_names()
        assert "projects" in tables, "projects table not found"

        # Check allowed_model_ids column exists
        columns = {col["name"]: col for col in inspector.get_columns("projects")}
        assert "allowed_model_ids" in columns, "allowed_model_ids column not found in projects"

        # Check it's an array type
        col_type = str(columns["allowed_model_ids"]["type"]).upper()
        assert "ARRAY" in col_type or "VARCHAR" in col_type, f"Unexpected type: {col_type}"

    def test_all_core_tables_exist(self, db_engine):
        """Verify all core tables exist after migration."""
        inspector = inspect(db_engine)
        tables = set(inspector.get_table_names())

        expected_tables = {
            # Auth
            "users",
            "refresh_tokens",
            "personal_access_tokens",
            # Projects
            "projects",
            "project_members",
            "labels",
            # Tasks & Jobs
            "tasks",
            "jobs",
            "images",
            # Annotations
            "image_tags",
            "detections",
            "segmentations",
            "keypoints",
            "pose_skeletons",
            # Data Management
            "shared_images",
            "tag_categories",
            "tags",
            "shared_image_tags",
            "project_images",
            # Attributes
            "attribute_schemas",
            "image_attributes",
            # Quality
            "image_quality_metrics",
            "quality_jobs",
            # Exports
            "saved_filters",
            "exports",
            "dataset_versions",
            "dataset_version_images",
            # BYOM
            "registered_models",
            # History
            "annotation_events",
            "version_snapshots",
            "project_activity",
        }

        missing = expected_tables - tables
        assert not missing, f"Missing tables: {missing}"

    def test_downgrade_upgrade_cycle(self, alembic_config, db_engine):
        """Test that downgrade and upgrade work correctly for BYOM migration."""
        # Downgrade to previous version
        command.downgrade(alembic_config, "l8f9a0b1c2d3")

        inspector = inspect(db_engine)

        # Verify registered_models is gone
        tables = inspector.get_table_names()
        assert "registered_models" not in tables, "registered_models should be dropped"

        # Verify allowed_model_ids is gone
        columns = {col["name"] for col in inspector.get_columns("projects")}
        assert "allowed_model_ids" not in columns, "allowed_model_ids should be dropped"

        # Upgrade back to head
        command.upgrade(alembic_config, "head")

        # Verify they're back
        inspector = inspect(db_engine)
        tables = inspector.get_table_names()
        assert "registered_models" in tables, "registered_models should be recreated"

        columns = {col["name"] for col in inspector.get_columns("projects")}
        assert "allowed_model_ids" in columns, "allowed_model_ids should be recreated"

    def test_outlines_stored_before_get_their_box(self, alembic_config, db_engine):
        """Going down and up again fills in the box of every outline that has a polygon, and only that."""
        command.upgrade(alembic_config, "head")
        command.downgrade(alembic_config, "s4f5a6b7c8d9")
        polygons = {
            "triangle": "[[0.5, 0.2], [0.1, 0.9], [0.7, 0.4]]",
            "json null": "null",
            "empty": "[]",
            "not points": '[["a", "b"], [[0.1, 0.2], [0.3, 0.4]]]',
            "no polygon": None,
        }
        with db_engine.begin() as conn:
            # The outlines are all that matters here, not the project, job and image they belong to
            conn.execute(text("SET LOCAL session_replication_role = replica"))
            for source, polygon in polygons.items():
                conn.execute(
                    text(
                        "INSERT INTO segmentations (id, image_id, label_id, format, polygon, source)"
                        " VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'polygon', CAST(:polygon AS jsonb), :source)"
                    ),
                    {"polygon": polygon, "source": source},
                )
        command.upgrade(alembic_config, "head")
        with db_engine.begin() as conn:
            rows = conn.execute(
                text(
                    "SELECT source, bbox_x_min, bbox_y_min, bbox_x_max, bbox_y_max FROM segmentations"
                )
            )
            boxes = {row.source: tuple(row)[1:] for row in rows}
            conn.execute(text("DELETE FROM segmentations"))
        assert boxes.pop("triangle") == (0.1, 0.2, 0.7, 0.9)
        assert set(boxes.values()) == {(None,) * 4} and len(boxes) == 4

    def test_tag_categories_made_without_the_flag_get_it(self, alembic_config, db_engine):
        command.downgrade(alembic_config, "v7c8d9e0f1a2")
        with db_engine.begin() as conn:
            # Without the project they belong to
            conn.execute(text("SET LOCAL session_replication_role = replica"))
            for name in ("uncategorized", "weather"):
                conn.execute(
                    text(
                        "INSERT INTO tag_categories (id, project_id, name) VALUES (gen_random_uuid(), 0, :name)"
                    ),
                    {"name": name},
                )
        command.upgrade(alembic_config, "head")
        with db_engine.begin() as conn:
            rows = conn.execute(text("SELECT name, is_uncategorized FROM tag_categories"))
            flags = {row.name: row.is_uncategorized for row in rows}
            conn.execute(text("DELETE FROM tag_categories"))
        assert flags == {"uncategorized": True, "weather": False}

    @pytest.mark.parametrize("already", ["w8d9e0f1a2b3", "c5d1f8a2e6b4"])
    def test_a_database_with_one_side_of_the_join_gets_the_other(
        self, alembic_config, db_engine, already
    ):
        """Versions and access tokens were made side by side, and a server may have run either first."""
        command.downgrade(alembic_config, "v7c8d9e0f1a2")
        command.upgrade(alembic_config, already)
        command.upgrade(alembic_config, "head")
        assert {"dataset_versions", "personal_access_tokens"} <= set(
            inspect(db_engine).get_table_names()
        )
