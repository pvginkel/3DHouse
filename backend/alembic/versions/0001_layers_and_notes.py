"""Layers and notes: Layer, Note and Measurement.

Adds the owner's Layers, the Notes pinned in them to a face of a house.yaml
element, and the Measurement a Note acts as when it is a saved ruler
measurement. A Side is a checked string, fixed in code. Deleting a Layer
deletes its Notes, and deleting a Note its Measurement.

Revision ID: 0001
Revises:
Create Date: 2026-12-13

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_SIDES = ("left", "right", "top", "underside")


def _side() -> sa.Enum:
    return sa.Enum(
        *_SIDES,
        name="side",
        native_enum=False,
        create_constraint=True,
        length=16,
    )


def upgrade() -> None:
    """Upgrade database schema."""
    op.create_table(
        "layers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False, unique=True),
        sa.Column("colour", sa.String(7), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.CheckConstraint("colour ~ '^#[0-9a-f]{6}$'", name="ck_layers_colour"),
    )
    op.create_table(
        "notes",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "layer_id",
            sa.Integer(),
            sa.ForeignKey("layers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("anchor_element", sa.String(100), nullable=False),
        sa.Column("anchor_side", _side(), nullable=False),
        sa.Column("anchor_x", sa.Double(), nullable=False),
        sa.Column("anchor_y", sa.Double(), nullable=False),
        sa.Column("view_eye_x", sa.Double(), nullable=True),
        sa.Column("view_eye_y", sa.Double(), nullable=True),
        sa.Column("view_eye_z", sa.Double(), nullable=True),
        sa.Column("view_target_x", sa.Double(), nullable=True),
        sa.Column("view_target_y", sa.Double(), nullable=True),
        sa.Column("view_target_z", sa.Double(), nullable=True),
        sa.Column("view_standing", sa.Boolean(), nullable=True),
        sa.CheckConstraint(
            "num_nulls(view_eye_x, view_eye_y, view_eye_z, view_target_x, "
            "view_target_y, view_target_z, view_standing) IN (0, 7)",
            name="ck_notes_view",
        ),
    )
    op.create_index("ix_notes_layer_id", "notes", ["layer_id"])
    op.create_table(
        "measurements",
        sa.Column(
            "note_id",
            sa.Integer(),
            sa.ForeignKey("notes.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("far_end_element", sa.String(100), nullable=False),
        sa.Column("far_end_side", _side(), nullable=False),
        sa.Column("far_end_x", sa.Double(), nullable=False),
        sa.Column("far_end_y", sa.Double(), nullable=False),
    )


def downgrade() -> None:
    """Downgrade database schema."""
    op.drop_table("measurements")
    op.drop_index("ix_notes_layer_id", table_name="notes")
    op.drop_table("notes")
    op.drop_table("layers")
