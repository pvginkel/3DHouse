"""ShareLinkService: the owner's share links, and what a token opens."""

import base64
import hashlib
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.exceptions import (
    InvalidOperationException,
    RecordNotFoundException,
    ShareLinkNotFoundException,
)
from app.models.layer import Layer
from app.models.measurement import Measurement
from app.models.note import Note
from app.models.photo import PhotoCopy
from app.models.share_link import ShareLink, shared_layers
from app.models.side import Side
from app.services.container import ServiceContainer
from app.services.share_link_service import ShareLinkService, day_of, opens_at
from tests.photo_files import photo


@pytest.fixture
def share_link_service(container: ServiceContainer) -> ShareLinkService:
    return container.share_link_service()


def _today() -> date:
    return day_of(datetime.now(UTC))


def _layer(session: Session, name: str, sort_order: int) -> Layer:
    layer = Layer(name=name, colour="#d64545", sort_order=sort_order)
    session.add(layer)
    session.flush()
    return layer


def _note(session: Session, layer: Layer, title: str = "Vochtplek") -> Note:
    note = Note(
        layer=layer,
        title=title,
        text="",
        anchor_element="test-muur",
        anchor_side=Side.LEFT,
        anchor_x=60.0,
        anchor_y=140.0,
    )
    session.add(note)
    session.flush()
    return note


def _shared_layer_rows(session: Session, share_link_id: int) -> int:
    return (
        session.scalar(
            select(func.count())
            .select_from(shared_layers)
            .where(shared_layers.c.share_link_id == share_link_id)
        )
        or 0
    )


class TestOpensAt:
    @pytest.mark.parametrize(
        ("expiry_date", "moment", "opens"),
        [
            # Winter time, UTC+1: the 15th of January runs from 23:00 UTC on
            # the 14th to 23:00 UTC on the 15th.
            (date(2026, 1, 15), datetime(2026, 1, 14, 23, 0, tzinfo=UTC), True),
            (date(2026, 1, 15), datetime(2026, 1, 15, 22, 59, 59, tzinfo=UTC), True),
            (date(2026, 1, 15), datetime(2026, 1, 15, 23, 0, tzinfo=UTC), False),
            (date(2026, 1, 14), datetime(2026, 1, 14, 23, 0, tzinfo=UTC), False),
            # Summer time, UTC+2: the 15th of July runs from 22:00 UTC on the
            # 14th to 22:00 UTC on the 15th.
            (date(2026, 7, 15), datetime(2026, 7, 14, 22, 0, tzinfo=UTC), True),
            (date(2026, 7, 15), datetime(2026, 7, 15, 21, 59, 59, tzinfo=UTC), True),
            (date(2026, 7, 15), datetime(2026, 7, 15, 22, 0, tzinfo=UTC), False),
            (date(2026, 7, 14), datetime(2026, 7, 14, 22, 0, tzinfo=UTC), False),
        ],
    )
    def test_opens_through_its_expiry_date_amsterdam_time(
        self, expiry_date: date, moment: datetime, opens: bool
    ):
        assert opens_at(expiry_date, moment) is opens

    @pytest.mark.parametrize(
        ("moment", "day"),
        [
            (datetime(2026, 1, 15, 22, 59, 59, tzinfo=UTC), date(2026, 1, 15)),
            (datetime(2026, 1, 15, 23, 0, tzinfo=UTC), date(2026, 1, 16)),
            (datetime(2026, 7, 15, 21, 59, 59, tzinfo=UTC), date(2026, 7, 15)),
            (datetime(2026, 7, 15, 22, 0, tzinfo=UTC), date(2026, 7, 16)),
        ],
    )
    def test_day_of(self, moment: datetime, day: date):
        assert day_of(moment) == day


class TestShareLinkService:
    # -- create_share_link -------------------------------------------------

    def test_create_share_link(
        self, session: Session, share_link_service: ShareLinkService
    ):
        # Made out of order, so the link's layers come in their sort order.
        correcties = _layer(session, "Correcties", 2)
        lekkage = _layer(session, "Lekkage badkamer", 1)
        _layer(session, "Maten", 3)

        new = share_link_service.create_share_link(
            "Loodgieter, lekkage badkamer", _today(), [correcties.id, lekkage.id]
        )

        link = new.view.share_link
        assert (link.name, link.expiry_date) == (
            "Loodgieter, lekkage badkamer",
            _today(),
        )
        assert new.view.layer_ids == [lekkage.id, correcties.id]
        assert new.view.expired is False
        assert share_link_service.get_share(new.token).layers == [lekkage, correcties]

    def test_create_share_link_keeps_only_the_tokens_hash(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)

        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])

        row = session.execute(
            select(ShareLink.name, ShareLink.token_hash, ShareLink.expiry_date).where(
                ShareLink.id == new.view.share_link.id
            )
        ).one()
        assert row.token_hash == hashlib.sha256(new.token.encode()).hexdigest()
        assert all(new.token not in str(value) for value in row)

    def test_create_share_link_makes_random_tokens_of_at_least_128_bits(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)

        tokens = {
            share_link_service.create_share_link(
                "Loodgieter", _today(), [layer.id]
            ).token
            for _ in range(5)
        }

        assert len(tokens) == 5
        assert all(
            len(base64.urlsafe_b64decode(token + "==")) >= 16 for token in tokens
        )

    def test_create_share_link_with_a_name_another_has(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        share_link_service.create_share_link("Aannemer dak", _today(), [layer.id])

        share_link_service.create_share_link("Aannemer dak", _today(), [layer.id])

        assert len(share_link_service.list_share_links()) == 2

    def test_create_share_link_with_a_layer_twice(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)

        new = share_link_service.create_share_link(
            "Loodgieter", _today(), [layer.id, layer.id]
        )

        assert new.view.layer_ids == [layer.id]

    def test_create_share_link_refuses_an_expiry_date_before_today(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        yesterday = _today() - timedelta(days=1)

        with pytest.raises(InvalidOperationException) as raised:
            share_link_service.create_share_link("Loodgieter", yesterday, [layer.id])

        assert raised.value.message == (
            f"Cannot make a share link because its expiry date {yesterday} "
            f"is before today, {_today()}"
        )
        assert share_link_service.list_share_links() == []

    def test_create_share_link_with_a_layer_that_does_not_exist(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)

        with pytest.raises(RecordNotFoundException) as raised:
            share_link_service.create_share_link(
                "Loodgieter", _today(), [layer.id, 999999]
            )

        assert raised.value.message == "Layer 999999 was not found"
        assert share_link_service.list_share_links() == []

    def test_no_two_share_links_share_a_token_hash(self, session: Session):
        session.add_all(
            [
                ShareLink(name="Loodgieter", token_hash="a" * 64, expiry_date=_today()),
                ShareLink(name="Schilder", token_hash="a" * 64, expiry_date=_today()),
            ]
        )

        with pytest.raises(IntegrityError):
            session.flush()

    # -- list_share_links --------------------------------------------------

    def test_list_share_links_without_share_links(
        self, share_link_service: ShareLinkService
    ):
        assert share_link_service.list_share_links() == []

    def test_list_share_links_in_the_order_they_were_made(
        self, session: Session, share_link_service: ShareLinkService
    ):
        lekkage = _layer(session, "Lekkage badkamer", 1)
        correcties = _layer(session, "Correcties", 2)
        loodgieter = share_link_service.create_share_link(
            "Loodgieter", _today() + timedelta(days=14), [lekkage.id]
        )
        schilder = share_link_service.create_share_link(
            "Schilder", _today(), [correcties.id, lekkage.id]
        )
        share_link_service.set_expiry_date(
            schilder.view.share_link.id, _today() - timedelta(days=1)
        )

        views = share_link_service.list_share_links()

        assert [(v.share_link.id, v.layer_ids, v.expired) for v in views] == [
            (loodgieter.view.share_link.id, [lekkage.id], False),
            (schilder.view.share_link.id, [lekkage.id, correcties.id], True),
        ]

    # -- update_share_link -------------------------------------------------

    def test_update_share_link(
        self, session: Session, share_link_service: ShareLinkService
    ):
        lekkage = _layer(session, "Lekkage badkamer", 1)
        correcties = _layer(session, "Correcties", 2)
        maten = _layer(session, "Maten", 3)
        new = share_link_service.create_share_link(
            "Loodgieter", _today(), [lekkage.id, correcties.id]
        )
        link_id = new.view.share_link.id
        token_hash = new.view.share_link.token_hash
        later = _today() + timedelta(days=30)

        view = share_link_service.update_share_link(
            link_id, "Aannemer dak", later, [correcties.id, maten.id]
        )

        assert (view.share_link.name, view.share_link.expiry_date) == (
            "Aannemer dak",
            later,
        )
        assert view.layer_ids == [correcties.id, maten.id]
        assert view.share_link.token_hash == token_hash
        assert share_link_service.get_share(new.token).layers == [correcties, maten]

    def test_update_share_link_opens_an_expired_link_again(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])
        link_id = new.view.share_link.id
        share_link_service.set_expiry_date(link_id, _today() - timedelta(days=1))
        with pytest.raises(ShareLinkNotFoundException):
            share_link_service.get_share(new.token)

        view = share_link_service.update_share_link(
            link_id, "Loodgieter", _today(), [layer.id]
        )

        assert view.expired is False
        assert share_link_service.get_share(new.token).layers == [layer]

    def test_update_share_link_refuses_an_expiry_date_before_today(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])
        link_id = new.view.share_link.id
        yesterday = _today() - timedelta(days=1)

        with pytest.raises(InvalidOperationException) as raised:
            share_link_service.update_share_link(
                link_id, "Schilder", yesterday, [layer.id]
            )

        assert raised.value.message == (
            f"Cannot change share link {link_id} because its expiry date "
            f"{yesterday} is before today, {_today()}"
        )
        [view] = share_link_service.list_share_links()
        assert (view.share_link.name, view.share_link.expiry_date) == (
            "Loodgieter",
            _today(),
        )

    def test_update_share_link_with_a_layer_that_does_not_exist(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])

        with pytest.raises(RecordNotFoundException) as raised:
            share_link_service.update_share_link(
                new.view.share_link.id, "Loodgieter", _today(), [999999]
            )

        assert raised.value.message == "Layer 999999 was not found"
        [view] = share_link_service.list_share_links()
        assert view.layer_ids == [layer.id]

    def test_update_share_link_that_does_not_exist(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)

        with pytest.raises(RecordNotFoundException) as raised:
            share_link_service.update_share_link(
                999999, "Loodgieter", _today(), [layer.id]
            )

        assert raised.value.message == "Share link 999999 was not found"

    # -- delete_share_link -------------------------------------------------

    def test_delete_share_link_leaves_nothing_of_it(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        doomed = share_link_service.create_share_link(
            "Loodgieter", _today(), [layer.id]
        )
        kept = share_link_service.create_share_link("Schilder", _today(), [layer.id])
        doomed_id = doomed.view.share_link.id

        share_link_service.delete_share_link(doomed_id)

        assert session.get(ShareLink, doomed_id) is None
        assert _shared_layer_rows(session, doomed_id) == 0
        with pytest.raises(ShareLinkNotFoundException):
            share_link_service.get_share(doomed.token)
        assert share_link_service.get_share(kept.token).layers == [layer]

    def test_delete_share_link_that_does_not_exist(
        self, share_link_service: ShareLinkService
    ):
        with pytest.raises(RecordNotFoundException) as raised:
            share_link_service.delete_share_link(999999)

        assert raised.value.message == "Share link 999999 was not found"

    # -- set_expiry_date ---------------------------------------------------

    def test_set_expiry_date_to_a_date_before_today(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])

        share_link_service.set_expiry_date(new.view.share_link.id, date(2026, 1, 1))

        [view] = share_link_service.list_share_links()
        assert (view.share_link.expiry_date, view.expired) == (date(2026, 1, 1), True)

    def test_set_expiry_date_of_a_link_that_does_not_exist(
        self, share_link_service: ShareLinkService
    ):
        with pytest.raises(RecordNotFoundException):
            share_link_service.set_expiry_date(999999, _today())

    # -- get_share ---------------------------------------------------------

    def test_get_share_opens_its_layers_alone(
        self, session: Session, share_link_service: ShareLinkService
    ):
        lekkage = _layer(session, "Lekkage badkamer", 1)
        correcties = _layer(session, "Correcties", 2)
        maten = _layer(session, "Maten", 3)
        vochtplek = _note(session, lekkage, "Vochtplek")
        _note(session, correcties, "Hoogte klopt niet")
        meting = _note(session, maten, "Breedte gang")
        session.add(
            Measurement(
                note=meting,
                far_end_element="test-muur",
                far_end_side=Side.LEFT,
                far_end_x=351.0,
                far_end_y=140.0,
            )
        )
        session.flush()
        new = share_link_service.create_share_link(
            "Loodgieter", _today(), [maten.id, lekkage.id]
        )

        share = share_link_service.get_share(new.token)

        assert share.layers == [lekkage, maten]
        assert share.notes == [vochtplek, meting]
        assert share.notes[1].measurement is not None

    def test_get_share_reaches_a_note_added_later_but_not_a_layer_made_later(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])
        later_note = _note(session, layer, "Later")
        later_layer = _layer(session, "Later", 2)
        _note(session, later_layer)

        share = share_link_service.get_share(new.token)

        assert share.layers == [layer]
        assert share.notes == [later_note]

    def test_get_share_drops_a_deleted_layer(
        self,
        session: Session,
        container: ServiceContainer,
        share_link_service: ShareLinkService,
    ):
        kept = _layer(session, "Lekkage badkamer", 1)
        doomed = _layer(session, "Correcties", 2)
        _note(session, doomed)
        new = share_link_service.create_share_link(
            "Loodgieter", _today(), [kept.id, doomed.id]
        )

        container.layer_service().delete_layer(doomed.id)

        share = share_link_service.get_share(new.token)
        assert (share.layers, share.notes) == ([kept], [])
        [view] = share_link_service.list_share_links()
        assert view.layer_ids == [kept.id]

    def test_get_share_of_a_link_whose_layers_are_all_deleted(
        self,
        session: Session,
        container: ServiceContainer,
        share_link_service: ShareLinkService,
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])

        container.layer_service().delete_layer(layer.id)

        share = share_link_service.get_share(new.token)
        assert (share.layers, share.notes) == ([], [])
        [view] = share_link_service.list_share_links()
        assert view.layer_ids == []

    def test_get_share_on_its_expiry_date(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)

        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])

        assert share_link_service.get_share(new.token).layers == [layer]

    def test_get_share_after_its_expiry_date(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])
        share_link_service.set_expiry_date(
            new.view.share_link.id, _today() - timedelta(days=1)
        )

        with pytest.raises(ShareLinkNotFoundException) as raised:
            share_link_service.get_share(new.token)

        assert raised.value.message == "Share link was not found"

    @pytest.mark.parametrize("token", ["", "unknown", "a" * 43])
    def test_get_share_with_an_unknown_token(
        self, share_link_service: ShareLinkService, token: str
    ):
        with pytest.raises(ShareLinkNotFoundException) as raised:
            share_link_service.get_share(token)

        assert raised.value.message == "Share link was not found"

    def test_get_share_with_what_the_database_holds(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])

        with pytest.raises(ShareLinkNotFoundException):
            share_link_service.get_share(new.view.share_link.token_hash)

    # -- get_copy ----------------------------------------------------------

    @pytest.mark.usefixtures("photo_files")
    @pytest.mark.parametrize("copy", list(PhotoCopy))
    def test_get_copy(
        self,
        session: Session,
        container: ServiceContainer,
        share_link_service: ShareLinkService,
        copy: PhotoCopy,
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        added = container.photo_service().add_photo(_note(session, layer).id, photo())
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])

        data = share_link_service.get_copy(new.token, added.id, copy)

        assert data == container.photo_service().get_copy(added.id, copy)

    @pytest.mark.usefixtures("photo_files")
    def test_get_copy_of_a_photo_outside_its_layers(
        self,
        session: Session,
        container: ServiceContainer,
        share_link_service: ShareLinkService,
    ):
        shared = _layer(session, "Lekkage badkamer", 1)
        private = _layer(session, "Correcties", 2)
        added = container.photo_service().add_photo(_note(session, private).id, photo())
        new = share_link_service.create_share_link("Loodgieter", _today(), [shared.id])

        with pytest.raises(ShareLinkNotFoundException) as raised:
            share_link_service.get_copy(new.token, added.id, PhotoCopy.VIEW)

        assert raised.value.message == "Share link was not found"

    def test_get_copy_of_a_photo_that_does_not_exist(
        self, session: Session, share_link_service: ShareLinkService
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])

        with pytest.raises(ShareLinkNotFoundException):
            share_link_service.get_copy(new.token, 999999, PhotoCopy.VIEW)

    @pytest.mark.usefixtures("photo_files")
    def test_get_copy_after_its_expiry_date(
        self,
        session: Session,
        container: ServiceContainer,
        share_link_service: ShareLinkService,
    ):
        layer = _layer(session, "Lekkage badkamer", 1)
        added = container.photo_service().add_photo(_note(session, layer).id, photo())
        new = share_link_service.create_share_link("Loodgieter", _today(), [layer.id])
        share_link_service.set_expiry_date(
            new.view.share_link.id, _today() - timedelta(days=1)
        )

        with pytest.raises(ShareLinkNotFoundException):
            share_link_service.get_copy(new.token, added.id, PhotoCopy.THUMBNAIL)
