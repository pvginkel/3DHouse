"""Photo: an image the owner uploaded to a note."""

from __future__ import annotations

from enum import StrEnum
from typing import TYPE_CHECKING

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.extensions import db

if TYPE_CHECKING:
    from app.models.note import Note


class PhotoCopy(StrEnum):
    """A resized copy of a Photo: a JPEG, upright, with no EXIF data."""

    VIEW = "view"
    THUMBNAIL = "thumbnail"


class Photo(db.Model):  # type: ignore[name-defined]
    """An image of a Note, kept as uploaded, with resized copies made from it.

    ``storage_key`` is where the bucket keeps the file as uploaded; each
    copy is kept beside it, under :func:`copy_key`. ``width`` and ``height``
    are the photo's size upright, after its EXIF rotation. ``position`` is
    its place in its Note's next/previous order, lowest first: upload order.
    """

    __tablename__ = "photos"
    __table_args__ = (
        sa.UniqueConstraint("note_id", "position", name="uq_photos_note_id_position"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    note_id: Mapped[int] = mapped_column(sa.ForeignKey("notes.id", ondelete="CASCADE"))
    position: Mapped[int] = mapped_column()
    storage_key: Mapped[str] = mapped_column(sa.String(100), unique=True)
    width: Mapped[int] = mapped_column()
    height: Mapped[int] = mapped_column()

    note: Mapped[Note] = relationship(back_populates="photos")


def copy_key(storage_key: str, copy: PhotoCopy) -> str:
    """Where the bucket keeps a photo's ``copy``: beside the photo as uploaded."""
    return f"{storage_key}-{copy}.jpg"


def file_keys(storage_key: str) -> list[str]:
    """Every file the bucket keeps of a photo: as uploaded, and its copies."""
    return [storage_key, *(copy_key(storage_key, copy) for copy in PhotoCopy)]
