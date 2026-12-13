"""Measurement: a Note that is a saved ruler measurement."""

from __future__ import annotations

from typing import TYPE_CHECKING

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.extensions import db
from app.models.side import Side, side_type

if TYPE_CHECKING:
    from app.models.note import Note


class Measurement(db.Model):  # type: ignore[name-defined]
    """The far end of a saved ruler measurement; its near end is its Note's anchor.

    The far end is anchored as a Note is. The length is not stored: it is the
    distance between the two ends on the house as it now is.
    """

    __tablename__ = "measurements"

    note_id: Mapped[int] = mapped_column(
        sa.ForeignKey("notes.id", ondelete="CASCADE"), primary_key=True
    )
    far_end_element: Mapped[str] = mapped_column(sa.String(100))
    far_end_side: Mapped[Side] = mapped_column(side_type())
    far_end_x: Mapped[float] = mapped_column(sa.Double())
    far_end_y: Mapped[float] = mapped_column(sa.Double())

    note: Mapped[Note] = relationship(back_populates="measurement")
