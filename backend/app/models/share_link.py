"""ShareLink: a link the owner makes to show some of their layers to someone else."""

from datetime import date

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from app.extensions import db

# The layers a ShareLink covers, a Shared Layer per row. A link's edit
# replaces its rows; deleting the link or the layer deletes them.
shared_layers = sa.Table(
    "shared_layers",
    db.metadata,
    sa.Column(
        "share_link_id",
        sa.ForeignKey("share_links.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    sa.Column(
        "layer_id",
        sa.ForeignKey("layers.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    ),
)


class ShareLink(db.Model):  # type: ignore[name-defined]
    """A link that opens the house, read-only, with the layers it covers.

    ``name`` is the owner's, never shown to the link's holder; two links may
    share one. The link's token is kept only as ``token_hash``, its SHA-256 in
    hex, by which a token is looked up. ``expiry_date`` is the link's last
    day: it opens until midnight at that day's end, Amsterdam time. Deleting
    a ShareLink leaves nothing of it.
    """

    __tablename__ = "share_links"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(sa.String(100))
    token_hash: Mapped[str] = mapped_column(sa.String(64), unique=True)
    expiry_date: Mapped[date] = mapped_column()
