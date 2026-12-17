"""The owner's share links: ``/api/share-links``."""

from typing import Any

from dependency_injector.wiring import Provide, inject
from flask import Blueprint, request
from spectree import Response as SpectreeResponse

from app.schemas.common import ApiErrorResponseSchema
from app.schemas.share_link_schema import (
    NewShareLinkResponse,
    ShareLinkListResponse,
    ShareLinkRequest,
    ShareLinkResponse,
)
from app.services.container import ServiceContainer
from app.services.share_link_service import ShareLinkService
from app.utils.spectree_config import api

share_links_bp = Blueprint("share_links", __name__, url_prefix="/share-links")


@share_links_bp.route("", methods=["GET"])
@api.validate(resp=SpectreeResponse(HTTP_200=ShareLinkListResponse))
@inject
def list_share_links(
    share_link_service: ShareLinkService = Provide[ServiceContainer.share_link_service],
) -> Any:
    """Every share link with its expiry date and layers, and never its token."""
    links = [
        ShareLinkResponse.of(view) for view in share_link_service.list_share_links()
    ]
    return ShareLinkListResponse(share_links=links).model_dump(mode="json")


@share_links_bp.route("", methods=["POST"])
@api.validate(
    json=ShareLinkRequest,
    resp=SpectreeResponse(
        HTTP_201=NewShareLinkResponse,
        HTTP_404=ApiErrorResponseSchema,
        HTTP_409=ApiErrorResponseSchema,
    ),
)
@inject
def create_share_link(
    share_link_service: ShareLinkService = Provide[ServiceContainer.share_link_service],
) -> Any:
    """Make a share link, answering its token this once.

    404 when one of its layers is gone; 409 when its expiry date is before
    today, Amsterdam time.
    """
    data = ShareLinkRequest.model_validate(request.get_json())
    new = share_link_service.create_share_link(
        data.name, data.expiry_date, data.layer_ids
    )
    return NewShareLinkResponse.of(new).model_dump(mode="json"), 201


@share_links_bp.route("/<int:share_link_id>", methods=["PUT"])
@api.validate(
    json=ShareLinkRequest,
    resp=SpectreeResponse(
        HTTP_200=ShareLinkResponse,
        HTTP_404=ApiErrorResponseSchema,
        HTTP_409=ApiErrorResponseSchema,
    ),
)
@inject
def update_share_link(
    share_link_id: int,
    share_link_service: ShareLinkService = Provide[ServiceContainer.share_link_service],
) -> Any:
    """Replace a share link's name, expiry date and layers; its token stays.

    404 when the link or one of its layers is gone; 409 when its expiry date
    is before today, Amsterdam time.
    """
    data = ShareLinkRequest.model_validate(request.get_json())
    view = share_link_service.update_share_link(
        share_link_id, data.name, data.expiry_date, data.layer_ids
    )
    return ShareLinkResponse.of(view).model_dump(mode="json")


@share_links_bp.route("/<int:share_link_id>", methods=["DELETE"])
@api.validate(resp=SpectreeResponse("HTTP_204", HTTP_404=ApiErrorResponseSchema))
@inject
def delete_share_link(
    share_link_id: int,
    share_link_service: ShareLinkService = Provide[ServiceContainer.share_link_service],
) -> Any:
    """Delete a share link: its address opens nothing from then on."""
    share_link_service.delete_share_link(share_link_id)
    return "", 204
