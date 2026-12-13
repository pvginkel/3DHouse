"""Notes: the owner's remarks, pinned to faces of the house, in layers."""

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.exceptions import InvalidOperationException, RecordNotFoundException
from app.models.layer import Layer
from app.models.measurement import Measurement
from app.models.note import Note
from app.schemas.note_schema import (
    AnchorSchema,
    NoteCreateRequest,
    NoteUpdateRequest,
    SavedViewSchema,
)
from app.services.photo_service import PhotoService


class NoteService:
    """Placing, changing and deleting Notes.

    An anchor is stored as it is given: the backend does not know the house.
    """

    def __init__(self, db_session: Session, photo_service: PhotoService) -> None:
        self.db_session = db_session
        self.photo_service = photo_service

    def list_notes(self) -> list[Note]:
        """Every Note, in the order they were placed, with its Measurement and Photos."""
        return list(
            self.db_session.scalars(
                select(Note)
                .options(selectinload(Note.measurement), selectinload(Note.photos))
                .order_by(Note.id)
            )
        )

    def create_note(self, data: NoteCreateRequest) -> Note:
        """Place a Note; a saved measurement when ``data`` has a measurement.

        Raises:
            RecordNotFoundException: No Layer has ``data.layer_id``.
        """
        note = Note(layer=self._layer(data.layer_id), title=data.title, text=data.text)
        _set_anchor(note, data.anchor)
        _set_view(note, data.view)
        if data.measurement is not None:
            note.measurement = Measurement()
            _set_far_end(note.measurement, data.measurement.far_end)
        self.db_session.add(note)
        self.db_session.flush()
        return note

    def update_note(self, note_id: int, data: NoteUpdateRequest) -> Note:
        """Replace what the owner can change of a Note.

        A saved measurement's anchor and far end are replaced together; its
        Layer, words and saved view are what ``data`` says, as for any Note.

        Raises:
            RecordNotFoundException: No Note has ``note_id``, or no Layer has
                ``data.layer_id``.
            InvalidOperationException: ``data`` gives a far end to a Note that
                is no saved measurement, or none to one that is.
        """
        note = self._get(note_id)
        if note.measurement is None and data.measurement is not None:
            raise InvalidOperationException(
                f"give note {note_id} a far end", "it is no saved measurement"
            )
        if note.measurement is not None and data.measurement is None:
            raise InvalidOperationException(
                f"clear the far end of note {note_id}", "it is a saved measurement"
            )
        note.layer = self._layer(data.layer_id)
        note.title = data.title
        note.text = data.text
        _set_anchor(note, data.anchor)
        _set_view(note, data.view)
        if note.measurement is not None and data.measurement is not None:
            _set_far_end(note.measurement, data.measurement.far_end)
        self.db_session.flush()
        return note

    def delete_note(self, note_id: int) -> None:
        """Delete a Note with its Measurement and its Photos, and their files.

        Raises:
            RecordNotFoundException: No Note has ``note_id``.
        """
        note = self._get(note_id)
        self.photo_service.delete_files_of_note(note_id)
        self.db_session.delete(note)
        self.db_session.flush()

    def _get(self, note_id: int) -> Note:
        note = self.db_session.get(Note, note_id)
        if note is None:
            raise RecordNotFoundException("Note", note_id)
        return note

    def _layer(self, layer_id: int) -> Layer:
        layer = self.db_session.get(Layer, layer_id)
        if layer is None:
            raise RecordNotFoundException("Layer", layer_id)
        return layer


def _set_anchor(note: Note, anchor: AnchorSchema) -> None:
    note.anchor_element = anchor.element
    note.anchor_side = anchor.side
    note.anchor_x = anchor.x
    note.anchor_y = anchor.y


def _set_view(note: Note, view: SavedViewSchema | None) -> None:
    note.view_eye_x = view.eye.x if view else None
    note.view_eye_y = view.eye.y if view else None
    note.view_eye_z = view.eye.z if view else None
    note.view_target_x = view.target.x if view else None
    note.view_target_y = view.target.y if view else None
    note.view_target_z = view.target.z if view else None
    note.view_standing = view.standing if view else None


def _set_far_end(measurement: Measurement, far_end: AnchorSchema) -> None:
    measurement.far_end_element = far_end.element
    measurement.far_end_side = far_end.side
    measurement.far_end_x = far_end.x
    measurement.far_end_y = far_end.y
