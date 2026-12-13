"""LayerService: the owner's layers, in their order."""

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.exceptions import RecordNotFoundException, ResourceConflictException
from app.models.layer import Layer
from app.models.measurement import Measurement
from app.models.note import Note
from app.models.photo import Photo, file_keys
from app.models.side import Side
from app.services.container import ServiceContainer
from app.services.layer_service import LayerService
from app.utils.after_commit import run_after_commit_callbacks
from tests.photo_files import photo


@pytest.fixture
def layer_service(container: ServiceContainer) -> LayerService:
    return container.layer_service()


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


def _photos(session: Session, note: Note, count: int) -> None:
    """``count`` photo rows, with no files: enough to count them."""
    for position in range(1, count + 1):
        session.add(
            Photo(
                note=note,
                position=position,
                storage_key=f"photos/note-{note.id}-{position}",
                width=4,
                height=3,
            )
        )
    session.flush()


class TestLayerService:
    def test_list_layers_without_layers(self, layer_service: LayerService):
        assert layer_service.list_layers() == []

    def test_list_layers_in_their_order_with_their_note_counts(
        self, session: Session, layer_service: LayerService
    ):
        # Made out of order, and two sharing a sort order, which the id breaks.
        maten = Layer(name="Maten", colour="#3a9a4a", sort_order=3)
        lekkage = Layer(name="Lekkage badkamer", colour="#d64545", sort_order=1)
        correcties = Layer(name="Correcties", colour="#2f6fd1", sort_order=3)
        session.add_all([maten, lekkage, correcties])
        session.flush()
        _note(session, lekkage)
        _note(session, lekkage)
        _note(session, maten)

        views = layer_service.list_layers()

        assert [(v.layer.name, v.note_count) for v in views] == [
            ("Lekkage badkamer", 2),
            ("Maten", 1),
            ("Correcties", 0),
        ]

    def test_list_layers_with_their_photo_counts(
        self, session: Session, layer_service: LayerService
    ):
        lekkage = Layer(name="Lekkage badkamer", colour="#d64545", sort_order=1)
        leeg = Layer(name="Leeg", colour="#8a8a8a", sort_order=2)
        session.add_all([lekkage, leeg])
        session.flush()
        _photos(session, _note(session, lekkage), 2)
        _photos(session, _note(session, lekkage), 1)
        _note(session, lekkage)
        _note(session, leeg)

        views = layer_service.list_layers()

        assert [(v.layer.name, v.note_count, v.photo_count) for v in views] == [
            ("Lekkage badkamer", 3, 3),
            ("Leeg", 1, 0),
        ]

    def test_create_layer_places_it_last(self, layer_service: LayerService):
        first = layer_service.create_layer("Lekkage badkamer", "#d64545")
        second = layer_service.create_layer("Correcties", "#2f6fd1")

        assert (
            first.layer.name,
            first.layer.colour,
            first.note_count,
            first.photo_count,
        ) == ("Lekkage badkamer", "#d64545", 0, 0)
        assert first.layer.id is not None
        assert second.layer.sort_order > first.layer.sort_order
        assert [v.layer.name for v in layer_service.list_layers()] == [
            "Lekkage badkamer",
            "Correcties",
        ]

    def test_create_layer_after_one_deleted(self, layer_service: LayerService):
        first = layer_service.create_layer("Lekkage badkamer", "#d64545")
        second = layer_service.create_layer("Correcties", "#2f6fd1")
        layer_service.delete_layer(second.layer.id)

        third = layer_service.create_layer("Maten", "#3a9a4a")

        assert third.layer.sort_order > first.layer.sort_order

    def test_create_layer_with_a_name_taken(self, layer_service: LayerService):
        layer_service.create_layer("Maten", "#3a9a4a")

        with pytest.raises(ResourceConflictException, match="name Maten"):
            layer_service.create_layer("Maten", "#8a8a8a")

    def test_update_layer_renames_and_recolours(
        self, session: Session, layer_service: LayerService
    ):
        view = layer_service.create_layer("Lekkage", "#d64545")
        _photos(session, _note(session, view.layer), 2)

        updated = layer_service.update_layer(view.layer.id, "Lekkage badkamer", "#2f6fd1")

        assert (
            updated.layer.name,
            updated.layer.colour,
            updated.note_count,
            updated.photo_count,
        ) == ("Lekkage badkamer", "#2f6fd1", 1, 2)
        assert updated.layer.sort_order == view.layer.sort_order

    def test_update_layer_keeping_its_name(self, layer_service: LayerService):
        view = layer_service.create_layer("Maten", "#3a9a4a")

        updated = layer_service.update_layer(view.layer.id, "Maten", "#8a8a8a")

        assert updated.layer.colour == "#8a8a8a"

    def test_update_layer_to_a_name_taken(self, layer_service: LayerService):
        layer_service.create_layer("Maten", "#3a9a4a")
        view = layer_service.create_layer("Correcties", "#2f6fd1")

        with pytest.raises(ResourceConflictException, match="name Maten"):
            layer_service.update_layer(view.layer.id, "Maten", "#2f6fd1")

    def test_update_layer_that_does_not_exist(self, layer_service: LayerService):
        with pytest.raises(RecordNotFoundException, match="Layer 999999"):
            layer_service.update_layer(999999, "Maten", "#3a9a4a")

    def test_delete_layer_deletes_its_notes_and_their_measurements(
        self, session: Session, layer_service: LayerService
    ):
        doomed = layer_service.create_layer("Maten", "#3a9a4a").layer
        kept = layer_service.create_layer("Correcties", "#2f6fd1").layer
        measured = _note(session, doomed, "Gevel")
        measured.measurement = Measurement(
            far_end_element="test-muur",
            far_end_side=Side.LEFT,
            far_end_x=351.0,
            far_end_y=140.0,
        )
        _note(session, doomed)
        kept_note = _note(session, kept)
        session.flush()
        session.expunge_all()

        layer_service.delete_layer(doomed.id)

        assert session.scalars(select(Layer.name)).all() == ["Correcties"]
        assert session.scalars(select(Note.id)).all() == [kept_note.id]
        assert session.scalars(select(Measurement.note_id)).all() == []

    @pytest.mark.usefixtures("photo_files")
    def test_delete_layer_deletes_its_photos_and_their_files(
        self,
        session: Session,
        container: ServiceContainer,
        layer_service: LayerService,
    ):
        doomed = layer_service.create_layer("Lekkage badkamer", "#d64545").layer
        kept = layer_service.create_layer("Correcties", "#2f6fd1").layer
        photo_service = container.photo_service()
        doomed_keys = [
            key
            for note in (_note(session, doomed), _note(session, doomed))
            for key in file_keys(photo_service.add_photo(note.id, photo()).storage_key)
        ]
        kept_photo = photo_service.add_photo(_note(session, kept).id, photo())
        session.expunge_all()

        layer_service.delete_layer(doomed.id)
        run_after_commit_callbacks()

        assert session.scalars(select(Photo.id)).all() == [kept_photo.id]
        s3_service = container.s3_service()
        assert [s3_service.file_exists(key) for key in doomed_keys] == [False] * 6
        assert [
            s3_service.file_exists(key) for key in file_keys(kept_photo.storage_key)
        ] == [True] * 3

    def test_delete_layer_that_does_not_exist(self, layer_service: LayerService):
        with pytest.raises(RecordNotFoundException, match="Layer 999999"):
            layer_service.delete_layer(999999)

    def test_the_database_refuses_two_layers_of_one_name(self, session: Session):
        session.add(Layer(name="Maten", colour="#3a9a4a", sort_order=1))
        session.add(Layer(name="Maten", colour="#8a8a8a", sort_order=2))

        with pytest.raises(IntegrityError, match="layers_name"):
            session.flush()

    @pytest.mark.parametrize("colour", ["#D64545", "d64545", "#d6454", "#d6454g"])
    def test_the_database_refuses_a_colour_not_rrggbb(
        self, session: Session, colour: str
    ):
        session.add(Layer(name="Maten", colour=colour, sort_order=1))

        with pytest.raises(IntegrityError, match="ck_layers_colour"):
            session.flush()

    def test_the_database_refuses_an_empty_name(self, session: Session):
        session.add(Layer(name=" ", colour="#3a9a4a", sort_order=1))

        with pytest.raises(IntegrityError, match="name"):
            session.flush()
