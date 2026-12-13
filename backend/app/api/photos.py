"""The photos of the owner's notes: ``/api/notes/<id>/photos`` and ``/api/photos``.

A photo's copies are served here, behind the owner's login, and never from
the bucket or the template's ``/api/cas/``, which the login does not guard.
"""

from typing import Any

from dependency_injector.wiring import Provide, inject
from flask import Blueprint, Response, request
from spectree import Response as SpectreeResponse

from app.exceptions import ValidationException
from app.models.photo import PhotoCopy
from app.schemas.common import ApiErrorResponseSchema
from app.schemas.photo_schema import PhotoResponse, PhotoUploadForm
from app.services.container import ServiceContainer
from app.services.photo_service import PhotoService
from app.utils.spectree_config import api

photos_bp = Blueprint("photos", __name__)

# A photo's copies never change: a new photo gets a new id.
_CACHE_CONTROL = "private, max-age=31536000, immutable"


@photos_bp.route("/notes/<int:note_id>/photos", methods=["POST"])
@api.validate(
    form=PhotoUploadForm,
    resp=SpectreeResponse(
        HTTP_201=PhotoResponse,
        HTTP_404=ApiErrorResponseSchema,
        HTTP_409=ApiErrorResponseSchema,
        HTTP_413=ApiErrorResponseSchema,
    ),
)
@inject
def add_photo(
    note_id: int,
    photo_service: PhotoService = Provide[ServiceContainer.photo_service],
) -> Any:
    """Add one photo to a note, last in its order.

    404 when the note is gone; 409 when the file is no JPEG, PNG or HEIC
    image that can be read; 413 when it is larger than a request may carry.
    """
    upload = request.files.get("file")
    if upload is None:
        raise ValidationException(
            "No photo in the request: it goes in the form's file field"
        )
    photo = photo_service.add_photo(note_id, upload.read())
    return PhotoResponse.of(photo).model_dump(mode="json"), 201


@photos_bp.route("/photos/<int:photo_id>/view", methods=["GET"])
@api.validate(
    resp=SpectreeResponse(
        HTTP_200=(None, "The photo's copy to view it at: a JPEG, upright"),
        HTTP_404=ApiErrorResponseSchema,
    )
)
@inject
def get_view(
    photo_id: int,
    photo_service: PhotoService = Provide[ServiceContainer.photo_service],
) -> Any:
    """A photo's copy to view it at."""
    return _send(photo_service, photo_id, PhotoCopy.VIEW)


@photos_bp.route("/photos/<int:photo_id>/thumbnail", methods=["GET"])
@api.validate(
    resp=SpectreeResponse(
        HTTP_200=(None, "The photo's thumbnail: a JPEG, upright"),
        HTTP_404=ApiErrorResponseSchema,
    )
)
@inject
def get_thumbnail(
    photo_id: int,
    photo_service: PhotoService = Provide[ServiceContainer.photo_service],
) -> Any:
    """A photo's thumbnail."""
    return _send(photo_service, photo_id, PhotoCopy.THUMBNAIL)


@photos_bp.route("/photos/<int:photo_id>", methods=["DELETE"])
@api.validate(resp=SpectreeResponse("HTTP_204", HTTP_404=ApiErrorResponseSchema))
@inject
def delete_photo(
    photo_id: int,
    photo_service: PhotoService = Provide[ServiceContainer.photo_service],
) -> Any:
    """Delete a photo; its note's other photos keep their order."""
    photo_service.delete_photo(photo_id)
    return "", 204


def _send(photo_service: PhotoService, photo_id: int, copy: PhotoCopy) -> Response:
    return Response(
        photo_service.get_copy(photo_id, copy),
        mimetype="image/jpeg",
        headers={"Cache-Control": _CACHE_CONTROL},
    )
