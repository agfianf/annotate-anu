"""flag the category of tags without a category

Every project has a category for tags without one, and `is_uncategorized` says that an image can have several of its tags. The flag was set once for the projects of that time. Projects made since had it false, so that these tags replaced each other. The API now sets it, and this does it for the projects in between.

Revision ID: a7c3e9f1b5d2
Revises: v7c8d9e0f1a2
Create Date: 2026-12-25 22:00:00.000000
"""

from alembic import op

revision = "a7c3e9f1b5d2"
down_revision = "v7c8d9e0f1a2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE tag_categories SET is_uncategorized = true WHERE name = 'uncategorized' AND NOT is_uncategorized"
    )


def downgrade() -> None:
    # The flag was meant to be set all along, and the older code reads it the same way.
    pass
