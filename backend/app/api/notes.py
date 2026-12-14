"""The owner's notes, pinned to faces of the house: ``/api/notes``."""

from typing import Any

from dependency_injector.wiring import Provide, inject
from flask import Blueprint, request
from spectree import Response as SpectreeResponse

from app.schemas.common import ApiErrorResponseSchema
from app.schemas.note_schema import (
    NoteCreateRequest,
    NoteListResponse,
    NoteResponse,
    NoteUpdateRequest,
)
from app.services.container import ServiceContainer
from app.services.note_service import NoteService
from app.utils.spectree_config import api

notes_bp = Blueprint("notes", __name__, url_prefix="/notes")


@notes_bp.route("", methods=["GET"])
@api.validate(resp=SpectreeResponse(HTTP_200=NoteListResponse))
@inject
def list_notes(
    note_service: NoteService = Provide[ServiceContainer.note_service],
) -> Any:
    """Every note of every layer, with its anchor, saved view and measurement."""
    notes = [NoteResponse.of(note) for note in note_service.list_notes()]
    return NoteListResponse(notes=notes).model_dump(mode="json")


@notes_bp.route("", methods=["POST"])
@api.validate(
    json=NoteCreateRequest,
    resp=SpectreeResponse(HTTP_201=NoteResponse, HTTP_404=ApiErrorResponseSchema),
)
@inject
def create_note(
    note_service: NoteService = Provide[ServiceContainer.note_service],
) -> Any:
    """Place a note, or a saved measurement: 404 when its layer is gone."""
    data = NoteCreateRequest.model_validate(request.get_json())
    return NoteResponse.of(note_service.create_note(data)).model_dump(mode="json"), 201


@notes_bp.route("/<int:note_id>", methods=["PUT"])
@api.validate(
    json=NoteUpdateRequest,
    resp=SpectreeResponse(
        HTTP_200=NoteResponse,
        HTTP_404=ApiErrorResponseSchema,
        HTTP_409=ApiErrorResponseSchema,
    ),
)
@inject
def update_note(
    note_id: int,
    note_service: NoteService = Provide[ServiceContainer.note_service],
) -> Any:
    """Replace a note's layer, words, anchor, saved view and far end.

    404 when the note or its layer is gone; 409 when the far end is given to a
    note that is no saved measurement, or left out of one that is.
    """
    data = NoteUpdateRequest.model_validate(request.get_json())
    note = note_service.update_note(note_id, data)
    return NoteResponse.of(note).model_dump(mode="json")


@notes_bp.route("/<int:note_id>", methods=["DELETE"])
@api.validate(resp=SpectreeResponse("HTTP_204", HTTP_404=ApiErrorResponseSchema))
@inject
def delete_note(
    note_id: int,
    note_service: NoteService = Provide[ServiceContainer.note_service],
) -> Any:
    """Delete a note with its measurement and photos."""
    note_service.delete_note(note_id)
    return "", 204
