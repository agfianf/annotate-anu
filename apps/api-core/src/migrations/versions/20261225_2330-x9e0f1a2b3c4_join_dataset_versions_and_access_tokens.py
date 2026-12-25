"""join the migrations of dataset versions with those of tag categories and access tokens

They were made at the same time from the same one, and either side may have run already. This changes nothing by itself: it makes sure that a database gets the side it does not have yet.

Revision ID: x9e0f1a2b3c4
Revises: w8d9e0f1a2b3, c5d1f8a2e6b4
Create Date: 2026-12-25 23:30:00.000000
"""

revision = "x9e0f1a2b3c4"
down_revision = ("w8d9e0f1a2b3", "c5d1f8a2e6b4")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
