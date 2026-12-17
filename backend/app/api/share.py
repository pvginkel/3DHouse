"""What a share link opens, read-only, under its token: ``/api/share/<token>``.

The token is the only gate: a caller signed out, signed in without the
owner's role, or the owner is answered alike. Whatever the token does not
open answers one 404, and nothing here writes.
"""

from typing import Any

from dependency_injector.wiring import Provide, inject
from flask import Blueprint, Response
from spectree import Response as SpectreeResponse

from app.models.photo import PhotoCopy
from app.schemas.common import ApiErrorResponseSchema
from app.schemas.share_link_schema import ShareResponse
from app.services.container import ServiceContainer
from app.services.share_link_service import ShareLinkService
from app.utils.auth import no_role_check, public
from app.utils.spectree_config import api

share_bp = Blueprint("share", __name__, url_prefix="/share")

# Every request reaches the server, which checks the link's expiry date.
_CACHE_CONTROL = "private, no-cache"


@share_bp.route("/<token>", methods=["GET"])
@public
@no_role_check
@api.validate(
    resp=SpectreeResponse(HTTP_200=ShareResponse, HTTP_404=ApiErrorResponseSchema)
)
@inject
def get_share(
    token: str,
    share_link_service: ShareLinkService = Provide[ServiceContainer.share_link_service],
) -> Any:
    """The link's layers and their notes, with saved views, measurements and photos.

    404 when the token is unknown, expired or deleted.
    """
    share = share_link_service.get_share(token)
    return ShareResponse.of(share, token).model_dump(mode="json")


@share_bp.route("/<token>/photos/<int:photo_id>/view", methods=["GET"])
@public
@no_role_check
@api.validate(
    resp=SpectreeResponse(
        HTTP_200=(None, "The photo's copy to view it at: a JPEG, upright"),
        HTTP_404=ApiErrorResponseSchema,
    )
)
@inject
def get_view(
    token: str,
    photo_id: int,
    share_link_service: ShareLinkService = Provide[ServiceContainer.share_link_service],
) -> Any:
    """A photo's copy to view it at, through the link: 404 outside its layers."""
    return _send(share_link_service, token, photo_id, PhotoCopy.VIEW)


@share_bp.route("/<token>/photos/<int:photo_id>/thumbnail", methods=["GET"])
@public
@no_role_check
@api.validate(
    resp=SpectreeResponse(
        HTTP_200=(None, "The photo's thumbnail: a JPEG, upright"),
        HTTP_404=ApiErrorResponseSchema,
    )
)
@inject
def get_thumbnail(
    token: str,
    photo_id: int,
    share_link_service: ShareLinkService = Provide[ServiceContainer.share_link_service],
) -> Any:
    """A photo's thumbnail, through the link: 404 outside its layers."""
    return _send(share_link_service, token, photo_id, PhotoCopy.THUMBNAIL)


def _send(
    share_link_service: ShareLinkService, token: str, photo_id: int, copy: PhotoCopy
) -> Response:
    return Response(
        share_link_service.get_copy(token, photo_id, copy),
        mimetype="image/jpeg",
        headers={"Cache-Control": _CACHE_CONTROL},
    )
