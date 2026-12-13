"""Note: a remark the owner pins to a face of an element of the house."""

from __future__ import annotations

from typing import TYPE_CHECKING

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.extensions import db
from app.models.side import Side, side_type

if TYPE_CHECKING:
    from app.models.layer import Layer
    from app.models.measurement import Measurement
    from app.models.photo import Photo


class Note(db.Model):  # type: ignore[name-defined]
    """A remark pinned to one spot on a face of a ``house.yaml`` element.

    The anchor is the element's ``id``, which of its faces, and x and y on
    that face in centimetres, in the face's own frame. It is stored as it was
    placed and never checked against the house: a Note whose element or spot
    has gone stays, and the site shows it as lost.

    The saved view is where the camera stood (``view_eye_*``), what it looked
    at (``view_target_*``), both in plan centimetres with z up, and whether it
    stood inside the house (``view_standing``): all seven set, or none.

    Its Photos are in their next/previous order. Deleting a Note deletes its
    Measurement and its Photos.
    """

    __tablename__ = "notes"
    __table_args__ = (
        sa.CheckConstraint(
            "num_nulls(view_eye_x, view_eye_y, view_eye_z, view_target_x, "
            "view_target_y, view_target_z, view_standing) IN (0, 7)",
            name="ck_notes_view",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    layer_id: Mapped[int] = mapped_column(
        sa.ForeignKey("layers.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(sa.String(200))
    text: Mapped[str] = mapped_column(sa.Text(), info={"allow_empty": True})
    anchor_element: Mapped[str] = mapped_column(sa.String(100))
    anchor_side: Mapped[Side] = mapped_column(side_type())
    anchor_x: Mapped[float] = mapped_column(sa.Double())
    anchor_y: Mapped[float] = mapped_column(sa.Double())
    view_eye_x: Mapped[float | None] = mapped_column(sa.Double())
    view_eye_y: Mapped[float | None] = mapped_column(sa.Double())
    view_eye_z: Mapped[float | None] = mapped_column(sa.Double())
    view_target_x: Mapped[float | None] = mapped_column(sa.Double())
    view_target_y: Mapped[float | None] = mapped_column(sa.Double())
    view_target_z: Mapped[float | None] = mapped_column(sa.Double())
    view_standing: Mapped[bool | None] = mapped_column()

    layer: Mapped[Layer] = relationship(back_populates="notes")
    measurement: Mapped[Measurement | None] = relationship(
        back_populates="note", cascade="all, delete-orphan", passive_deletes=True
    )
    photos: Mapped[list[Photo]] = relationship(
        back_populates="note",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="Photo.position",
    )
