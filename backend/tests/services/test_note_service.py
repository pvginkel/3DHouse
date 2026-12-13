"""NoteService: the owner's notes, pinned to faces of the house."""

from typing import Any

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.exceptions import InvalidOperationException, RecordNotFoundException
from app.models.layer import Layer
from app.models.measurement import Measurement
from app.models.note import Note
from app.models.photo import Photo, file_keys
from app.models.side import Side
from app.schemas.note_schema import NoteCreateRequest, NoteUpdateRequest
from app.services.container import ServiceContainer
from app.services.note_service import NoteService
from app.utils.after_commit import run_after_commit_callbacks
from tests.photo_files import photo

_VIEW = {
    "eye": {"x": 410.0, "y": 220.0, "z": 160.0},
    "target": {"x": 455.0, "y": 240.0, "z": 210.0},
    "standing": True,
}


@pytest.fixture
def note_service(container: ServiceContainer) -> NoteService:
    return container.note_service()


@pytest.fixture
def lekkage(session: Session) -> Layer:
    layer = Layer(name="Lekkage badkamer", colour="#d64545", sort_order=1)
    session.add(layer)
    session.flush()
    return layer


@pytest.fixture
def maten(session: Session) -> Layer:
    layer = Layer(name="Maten", colour="#3a9a4a", sort_order=2)
    session.add(layer)
    session.flush()
    return layer


def _anchor(element: str = "test-muur", side: str = "left", x: float = 60, y: float = 140):
    return {"element": element, "side": side, "x": x, "y": y}


def _create(layer: Layer, **fields: Any) -> NoteCreateRequest:
    return NoteCreateRequest.model_validate(
        {"layer_id": layer.id, "title": "Vochtplek", "anchor": _anchor(), **fields}
    )


def _update(note: Note, **fields: Any) -> NoteUpdateRequest:
    """The note as it is, with ``fields`` changed."""
    current = {
        "layer_id": note.layer_id,
        "title": note.title,
        "text": note.text,
        "anchor": _anchor(
            note.anchor_element, note.anchor_side, note.anchor_x, note.anchor_y
        ),
        "view": None,
        "measurement": None,
    }
    if note.measurement is not None:
        current["measurement"] = {"far_end": _anchor("test-muur", "left", 351, 140)}
    return NoteUpdateRequest.model_validate({**current, **fields})


class TestNoteService:
    def test_list_notes_without_notes(self, note_service: NoteService):
        assert note_service.list_notes() == []

    def test_list_notes_in_the_order_placed(
        self, note_service: NoteService, lekkage: Layer, maten: Layer
    ):
        first = note_service.create_note(_create(maten, title="Gevel"))
        second = note_service.create_note(_create(lekkage, title="Plafond"))
        third = note_service.create_note(_create(maten, title="Raam"))

        assert note_service.list_notes() == [first, second, third]

    def test_list_notes_with_their_photos_in_order(
        self, session: Session, note_service: NoteService, lekkage: Layer
    ):
        note = note_service.create_note(_create(lekkage))
        photos = [
            Photo(
                note=note,
                position=position,
                storage_key=f"photos/{position}",
                width=4,
                height=3,
            )
            for position in (3, 1, 2)
        ]
        session.add_all(photos)
        session.flush()
        session.expunge_all()

        (listed,) = note_service.list_notes()

        assert [photo.position for photo in listed.photos] == [1, 2, 3]

    def test_create_note(self, note_service: NoteService, lekkage: Layer):
        note = note_service.create_note(
            _create(
                lekkage,
                title="Vochtplek boven het raam",
                text="Lekt bij harde regen",
                anchor=_anchor("test-raam", "right", 40.5, -12.25),
            )
        )

        assert note.id is not None
        assert (note.layer_id, note.title, note.text) == (
            lekkage.id,
            "Vochtplek boven het raam",
            "Lekt bij harde regen",
        )
        assert (note.anchor_element, note.anchor_side, note.anchor_x, note.anchor_y) == (
            "test-raam",
            Side.RIGHT,
            40.5,
            -12.25,
        )
        assert note.view_standing is None
        assert note.view_eye_x is None
        assert note.measurement is None

    def test_create_note_keeps_empty_text(
        self, session: Session, note_service: NoteService, lekkage: Layer
    ):
        note = note_service.create_note(_create(lekkage, text=""))
        session.expire(note)

        assert note.text == ""

    def test_create_note_with_a_saved_view(
        self, note_service: NoteService, lekkage: Layer
    ):
        note = note_service.create_note(_create(lekkage, view=_VIEW))

        assert (
            note.view_eye_x,
            note.view_eye_y,
            note.view_eye_z,
            note.view_target_x,
            note.view_target_y,
            note.view_target_z,
            note.view_standing,
        ) == (410.0, 220.0, 160.0, 455.0, 240.0, 210.0, True)

    def test_create_saved_measurement(self, note_service: NoteService, maten: Layer):
        note = note_service.create_note(
            _create(
                maten,
                title="Gevel",
                anchor=_anchor("test-gevel", "left", 0, 120),
                measurement={"far_end": _anchor("test-gevel", "left", 291, 120)},
            )
        )

        assert note.measurement is not None
        assert note.measurement.note_id == note.id
        assert (
            note.measurement.far_end_element,
            note.measurement.far_end_side,
            note.measurement.far_end_x,
            note.measurement.far_end_y,
        ) == ("test-gevel", Side.LEFT, 291.0, 120.0)

    def test_create_note_in_a_layer_that_does_not_exist(
        self, note_service: NoteService, lekkage: Layer
    ):
        request = _create(lekkage)
        request.layer_id = 999999

        with pytest.raises(RecordNotFoundException, match="Layer 999999"):
            note_service.create_note(request)

    def test_update_note_replaces_layer_words_anchor_and_view(
        self, note_service: NoteService, lekkage: Layer, maten: Layer
    ):
        note = note_service.create_note(_create(lekkage))

        updated = note_service.update_note(
            note.id,
            _update(
                note,
                layer_id=maten.id,
                title="Plafond onder de badkamer",
                text="Bruine kring",
                anchor=_anchor("test-vloer", "underside", 512, 318),
                view=_VIEW,
            ),
        )

        assert updated.id == note.id
        assert (updated.layer_id, updated.layer, updated.title, updated.text) == (
            maten.id,
            maten,
            "Plafond onder de badkamer",
            "Bruine kring",
        )
        assert (updated.anchor_element, updated.anchor_side) == (
            "test-vloer",
            Side.UNDERSIDE,
        )
        assert (updated.anchor_x, updated.anchor_y) == (512.0, 318.0)
        assert updated.view_standing is True
        assert updated.view_target_z == 210.0

    def test_update_note_clears_the_saved_view(
        self, note_service: NoteService, lekkage: Layer
    ):
        note = note_service.create_note(_create(lekkage, view=_VIEW))

        updated = note_service.update_note(note.id, _update(note, view=None))

        assert updated.view_standing is None
        assert updated.view_eye_x is None
        assert updated.view_target_z is None

    def test_update_saved_measurement_replaces_both_ends_and_keeps_the_rest(
        self, note_service: NoteService, maten: Layer
    ):
        note = note_service.create_note(
            _create(
                maten,
                title="Gevel",
                text="Van hoek tot hoek",
                view=_VIEW,
                measurement={"far_end": _anchor("test-gevel", "left", 291, 120)},
            )
        )

        updated = note_service.update_note(
            note.id,
            _update(
                note,
                view=_VIEW,
                anchor=_anchor("test-gevel-nieuw", "right", 5, 100),
                measurement={"far_end": _anchor("test-gevel-nieuw", "right", 301, 100)},
            ),
        )

        assert (updated.anchor_element, updated.anchor_x) == ("test-gevel-nieuw", 5.0)
        assert updated.measurement is not None
        assert (
            updated.measurement.far_end_element,
            updated.measurement.far_end_side,
            updated.measurement.far_end_x,
        ) == ("test-gevel-nieuw", Side.RIGHT, 301.0)
        assert (updated.layer_id, updated.title, updated.text) == (
            maten.id,
            "Gevel",
            "Van hoek tot hoek",
        )
        assert updated.view_standing is True

    def test_update_note_refuses_a_far_end_for_a_note(
        self, note_service: NoteService, lekkage: Layer
    ):
        note = note_service.create_note(_create(lekkage))
        request = _update(note, measurement={"far_end": _anchor()})

        with pytest.raises(InvalidOperationException, match="no saved measurement"):
            note_service.update_note(note.id, request)

    def test_update_saved_measurement_refuses_to_drop_its_far_end(
        self, note_service: NoteService, maten: Layer
    ):
        note = note_service.create_note(
            _create(maten, measurement={"far_end": _anchor(x=291)})
        )
        request = _update(note, measurement=None)

        with pytest.raises(InvalidOperationException, match="is a saved measurement"):
            note_service.update_note(note.id, request)

    def test_update_note_that_does_not_exist(
        self, note_service: NoteService, lekkage: Layer
    ):
        note = note_service.create_note(_create(lekkage))
        request = _update(note)

        with pytest.raises(RecordNotFoundException, match="Note 999999"):
            note_service.update_note(999999, request)

    def test_update_note_into_a_layer_that_does_not_exist(
        self, note_service: NoteService, lekkage: Layer
    ):
        note = note_service.create_note(_create(lekkage))
        request = _update(note, layer_id=999999)

        with pytest.raises(RecordNotFoundException, match="Layer 999999"):
            note_service.update_note(note.id, request)

    def test_delete_note_deletes_its_measurement(
        self, session: Session, note_service: NoteService, maten: Layer
    ):
        doomed = note_service.create_note(
            _create(maten, measurement={"far_end": _anchor(x=291)})
        )
        kept = note_service.create_note(_create(maten))
        session.expunge_all()

        note_service.delete_note(doomed.id)

        assert session.scalars(select(Note.id)).all() == [kept.id]
        assert session.scalars(select(Measurement.note_id)).all() == []
        assert session.scalars(select(Layer.name)).all() == ["Maten"]

    @pytest.mark.usefixtures("photo_files")
    def test_delete_note_deletes_its_photos_and_their_files(
        self,
        session: Session,
        container: ServiceContainer,
        note_service: NoteService,
        lekkage: Layer,
    ):
        doomed = note_service.create_note(_create(lekkage))
        kept = note_service.create_note(_create(lekkage))
        photo_service = container.photo_service()
        doomed_keys = [
            key
            for _ in "12"
            for key in file_keys(photo_service.add_photo(doomed.id, photo()).storage_key)
        ]
        kept_photo = photo_service.add_photo(kept.id, photo())
        session.expunge_all()

        note_service.delete_note(doomed.id)
        run_after_commit_callbacks()

        assert session.scalars(select(Photo.id)).all() == [kept_photo.id]
        s3_service = container.s3_service()
        assert [s3_service.file_exists(key) for key in doomed_keys] == [False] * 6
        assert [
            s3_service.file_exists(key) for key in file_keys(kept_photo.storage_key)
        ] == [True] * 3

    def test_delete_note_that_does_not_exist(self, note_service: NoteService):
        with pytest.raises(RecordNotFoundException, match="Note 999999"):
            note_service.delete_note(999999)

    def test_the_database_refuses_part_of_a_saved_view(
        self, session: Session, lekkage: Layer
    ):
        session.add(
            Note(
                layer=lekkage,
                title="Vochtplek",
                text="",
                anchor_element="test-muur",
                anchor_side=Side.LEFT,
                anchor_x=60.0,
                anchor_y=140.0,
                view_eye_x=410.0,
                view_eye_y=220.0,
                view_eye_z=160.0,
            )
        )

        with pytest.raises(IntegrityError, match="ck_notes_view"):
            session.flush()

    @pytest.mark.parametrize(
        ("table", "column", "key"),
        [("notes", "anchor_side", "id"), ("measurements", "far_end_side", "note_id")],
    )
    def test_the_database_refuses_a_side_it_does_not_know(
        self,
        session: Session,
        note_service: NoteService,
        maten: Layer,
        table: str,
        column: str,
        key: str,
    ):
        note = note_service.create_note(
            _create(maten, measurement={"far_end": _anchor(x=291)})
        )

        with pytest.raises(IntegrityError, match="side"):
            session.execute(
                text(f"UPDATE {table} SET {column} = 'front' WHERE {key} = :id"),
                {"id": note.id},
            )
