"""Share links: the owner's links to some of their layers, opened by a token."""

import hashlib
import secrets
from collections.abc import Collection
from dataclasses import dataclass
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session, selectinload

from app.exceptions import (
    InvalidOperationException,
    RecordNotFoundException,
    ShareLinkNotFoundException,
)
from app.models.layer import Layer
from app.models.note import Note
from app.models.photo import Photo, PhotoCopy
from app.models.share_link import ShareLink, shared_layers
from app.services.photo_service import PhotoService

_AMSTERDAM = ZoneInfo("Europe/Amsterdam")

# A token's random bytes: 256 bits, where a token holds at least 128.
_TOKEN_BYTES = 32


def day_of(moment: datetime) -> date:
    """The day ``moment`` falls on in Amsterdam, by which an expiry date is read."""
    return moment.astimezone(_AMSTERDAM).date()


def opens_at(expiry_date: date, moment: datetime) -> bool:
    """Whether a link with ``expiry_date`` opens at ``moment``.

    It opens all of its expiry date and stops at midnight at that day's end,
    Amsterdam time.
    """
    return day_of(moment) <= expiry_date


@dataclass(frozen=True)
class ShareLinkView:
    """A ShareLink with its Layers in their order, and whether it has expired."""

    share_link: ShareLink
    layer_ids: list[int]
    expired: bool


@dataclass(frozen=True)
class NewShareLink:
    """A ShareLink just made, with its token: the one time the token is known."""

    view: ShareLinkView
    token: str


@dataclass(frozen=True)
class Share:
    """What a ShareLink opens: its Layers in their order, and their Notes."""

    layers: list[Layer]
    notes: list[Note]


class ShareLinkService:
    """Making, changing and deleting ShareLinks, and reading what a token opens.

    A token is kept only as its hash. What it opens is checked against its
    link's expiry date on every read.
    """

    def __init__(self, db_session: Session, photo_service: PhotoService) -> None:
        self.db_session = db_session
        self.photo_service = photo_service

    def list_share_links(self) -> list[ShareLinkView]:
        """Every ShareLink, in the order they were made, expired ones included."""
        links = self.db_session.scalars(select(ShareLink).order_by(ShareLink.id))
        layer_ids = self._layer_ids()
        now = datetime.now(UTC)
        return [
            ShareLinkView(
                link, layer_ids.get(link.id, []), not opens_at(link.expiry_date, now)
            )
            for link in links
        ]

    def create_share_link(
        self, name: str, expiry_date: date, layer_ids: Collection[int]
    ) -> NewShareLink:
        """Make a ShareLink covering ``layer_ids``, with a new random token.

        Raises:
            InvalidOperationException: ``expiry_date`` is before today.
            RecordNotFoundException: No Layer has one of ``layer_ids``.
        """
        self._check_expiry_date(expiry_date, "make a share link")
        self._check_layers(layer_ids)
        token = secrets.token_urlsafe(_TOKEN_BYTES)
        link = ShareLink(name=name, token_hash=_hash(token), expiry_date=expiry_date)
        self.db_session.add(link)
        self.db_session.flush()
        self._cover(link.id, layer_ids)
        return NewShareLink(self._view(link), token)

    def update_share_link(
        self,
        share_link_id: int,
        name: str,
        expiry_date: date,
        layer_ids: Collection[int],
    ) -> ShareLinkView:
        """Replace a ShareLink's name, expiry date and Layers; its token stays.

        Raises:
            RecordNotFoundException: No ShareLink has ``share_link_id``, or no
                Layer has one of ``layer_ids``.
            InvalidOperationException: ``expiry_date`` is before today.
        """
        link = self._get(share_link_id)
        self._check_expiry_date(expiry_date, f"change share link {share_link_id}")
        self._check_layers(layer_ids)
        link.name = name
        link.expiry_date = expiry_date
        self.db_session.execute(
            delete(shared_layers).where(shared_layers.c.share_link_id == share_link_id)
        )
        self._cover(share_link_id, layer_ids)
        self.db_session.flush()
        return self._view(link)

    def delete_share_link(self, share_link_id: int) -> None:
        """Delete a ShareLink, leaving nothing of it.

        Raises:
            RecordNotFoundException: No ShareLink has ``share_link_id``.
        """
        self.db_session.delete(self._get(share_link_id))
        self.db_session.flush()

    def set_expiry_date(self, share_link_id: int, expiry_date: date) -> None:
        """Set a ShareLink's expiry date to any date, a past one too: for the tests.

        Raises:
            RecordNotFoundException: No ShareLink has ``share_link_id``.
        """
        self._get(share_link_id).expiry_date = expiry_date
        self.db_session.flush()

    def get_share(self, token: str) -> Share:
        """What ``token`` opens: its link's Layers, and their Notes with their
        Measurements and Photos, in the order they were placed.

        Raises:
            ShareLinkNotFoundException: ``token`` opens no ShareLink now.
        """
        link = self._open(token)
        covered = select(shared_layers.c.layer_id).where(
            shared_layers.c.share_link_id == link.id
        )
        layers = self.db_session.scalars(
            select(Layer)
            .where(Layer.id.in_(covered))
            .order_by(Layer.sort_order, Layer.id)
        )
        notes = self.db_session.scalars(
            select(Note)
            .where(Note.layer_id.in_(covered))
            .options(selectinload(Note.measurement), selectinload(Note.photos))
            .order_by(Note.id)
        )
        return Share(list(layers), list(notes))

    def get_copy(self, token: str, photo_id: int, copy: PhotoCopy) -> bytes:
        """A Photo's ``copy`` through ``token``, a JPEG; never the Photo as uploaded.

        Raises:
            ShareLinkNotFoundException: ``token`` opens no ShareLink now, or
                the Photo is in none of its Layers.
        """
        link = self._open(token)
        shared = self.db_session.scalar(
            select(Photo.id)
            .join(Photo.note)
            .join(shared_layers, shared_layers.c.layer_id == Note.layer_id)
            .where(Photo.id == photo_id, shared_layers.c.share_link_id == link.id)
        )
        if shared is None:
            raise ShareLinkNotFoundException()
        return self.photo_service.get_copy(photo_id, copy)

    def _open(self, token: str) -> ShareLink:
        link: ShareLink | None = self.db_session.scalar(
            select(ShareLink).where(ShareLink.token_hash == _hash(token))
        )
        if link is None or not opens_at(link.expiry_date, datetime.now(UTC)):
            raise ShareLinkNotFoundException()
        return link

    def _get(self, share_link_id: int) -> ShareLink:
        link = self.db_session.get(ShareLink, share_link_id)
        if link is None:
            raise RecordNotFoundException("Share link", share_link_id)
        return link

    def _view(self, link: ShareLink) -> ShareLinkView:
        return ShareLinkView(
            link,
            self._layer_ids(link.id).get(link.id, []),
            not opens_at(link.expiry_date, datetime.now(UTC)),
        )

    def _layer_ids(self, share_link_id: int | None = None) -> dict[int, list[int]]:
        """The Layers each ShareLink covers, in their order: of one link, or of all."""
        query = (
            select(shared_layers.c.share_link_id, shared_layers.c.layer_id)
            .join(Layer, Layer.id == shared_layers.c.layer_id)
            .order_by(Layer.sort_order, Layer.id)
        )
        if share_link_id is not None:
            query = query.where(shared_layers.c.share_link_id == share_link_id)
        layer_ids: dict[int, list[int]] = {}
        for row in self.db_session.execute(query):
            layer_ids.setdefault(row.share_link_id, []).append(row.layer_id)
        return layer_ids

    def _check_expiry_date(self, expiry_date: date, operation: str) -> None:
        now = datetime.now(UTC)
        if not opens_at(expiry_date, now):
            raise InvalidOperationException(
                operation,
                f"its expiry date {expiry_date} is before today, {day_of(now)}",
            )

    def _check_layers(self, layer_ids: Collection[int]) -> None:
        found = set(
            self.db_session.scalars(select(Layer.id).where(Layer.id.in_(layer_ids)))
        )
        missing = sorted(set(layer_ids) - found)
        if missing:
            raise RecordNotFoundException("Layer", missing[0])

    def _cover(self, share_link_id: int, layer_ids: Collection[int]) -> None:
        self.db_session.execute(
            insert(shared_layers),
            [
                {"share_link_id": share_link_id, "layer_id": layer_id}
                for layer_id in set(layer_ids)
            ],
        )


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
