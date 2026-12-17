"""Layer: a group of the owner's notes, shown or hidden together."""

from __future__ import annotations

from typing import TYPE_CHECKING

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.extensions import db

if TYPE_CHECKING:
    from app.models.note import Note


class Layer(db.Model):  # type: ignore[name-defined]
    """A group of notes the owner makes, drawn in its own colour.

    ``colour`` is ``#rrggbb`` in lowercase. ``sort_order`` is the Layer's
    place in the owner's list, lowest first. Deleting a Layer deletes its
    Notes, and drops it from the share links that cover it.
    """

    __tablename__ = "layers"
    __table_args__ = (
        sa.CheckConstraint("colour ~ '^#[0-9a-f]{6}$'", name="ck_layers_colour"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(sa.String(100), unique=True)
    colour: Mapped[str] = mapped_column(sa.String(7))
    sort_order: Mapped[int] = mapped_column()

    notes: Mapped[list[Note]] = relationship(
        back_populates="layer", cascade="all, delete-orphan", passive_deletes=True
    )
