"""Testing endpoints for share links: state the owner's API cannot make."""

from typing import Any

from dependency_injector.wiring import Provide, inject
from flask import Blueprint, request
from spectree import Response as SpectreeResponse

from app.schemas.common import ApiErrorResponseSchema
from app.schemas.testing_share_links import ExpiryDateRequest
from app.services.container import ServiceContainer
from app.services.share_link_service import ShareLinkService
from app.utils.spectree_config import api

testing_share_links_bp = Blueprint(
    "testing_share_links", __name__, url_prefix="/api/testing/share-links"
)


@testing_share_links_bp.before_request
def check_testing_mode() -> Any:
    """Reject requests when the server is not running in testing mode."""
    from app.api.testing_guard import reject_if_not_testing

    return reject_if_not_testing()


@testing_share_links_bp.route("/<int:share_link_id>/expiry-date", methods=["PUT"])
@api.validate(
    json=ExpiryDateRequest,
    resp=SpectreeResponse("HTTP_204", HTTP_404=ApiErrorResponseSchema),
)
@inject
def set_expiry_date(
    share_link_id: int,
    share_link_service: ShareLinkService = Provide[ServiceContainer.share_link_service],
) -> Any:
    """Set a share link's expiry date to any date, a past one included."""
    data = ExpiryDateRequest.model_validate(request.get_json())
    share_link_service.set_expiry_date(share_link_id, data.expiry_date)
    return "", 204
