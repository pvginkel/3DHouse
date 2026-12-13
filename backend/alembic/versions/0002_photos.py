"""Photos: the images the owner uploads to a note.

Adds Photo: an image of a Note, kept in the bucket as uploaded under its
storage key, with resized copies beside it. Its width and height are its
size upright; its position is its place in its Note's next/previous order,
which no two Photos of one Note share. Deleting a Note deletes its Photos.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-13

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade database schema."""
    op.create_table(
        "photos",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "note_id",
            sa.Integer(),
            sa.ForeignKey("notes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("storage_key", sa.String(100), nullable=False, unique=True),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.UniqueConstraint("note_id", "position", name="uq_photos_note_id_position"),
    )


def downgrade() -> None:
    """Downgrade database schema."""
    op.drop_table("photos")
