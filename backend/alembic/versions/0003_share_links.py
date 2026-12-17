"""Share links: ShareLink and the layers each covers.

Adds ShareLink: a link the owner makes, with a name, the SHA-256 of its
token, which no two links share, and its expiry date; and shared_layers,
the Layers each link covers, a Shared Layer per row. Deleting a link
deletes its rows there, and deleting a Layer drops it from every link.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-17

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade database schema."""
    op.create_table(
        "share_links",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expiry_date", sa.Date(), nullable=False),
    )
    op.create_table(
        "shared_layers",
        sa.Column(
            "share_link_id",
            sa.Integer(),
            sa.ForeignKey("share_links.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "layer_id",
            sa.Integer(),
            sa.ForeignKey("layers.id", ondelete="CASCADE"),
            primary_key=True,
        ),
    )
    op.create_index("ix_shared_layers_layer_id", "shared_layers", ["layer_id"])


def downgrade() -> None:
    """Downgrade database schema."""
    op.drop_index("ix_shared_layers_layer_id", table_name="shared_layers")
    op.drop_table("shared_layers")
    op.drop_table("share_links")
