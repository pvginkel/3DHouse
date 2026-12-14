"""The owner's layers: ``/api/layers``."""

from typing import Any

from dependency_injector.wiring import Provide, inject
from flask import Blueprint, request
from spectree import Response as SpectreeResponse

from app.schemas.common import ApiErrorResponseSchema
from app.schemas.layer_schema import LayerListResponse, LayerRequest, LayerResponse
from app.services.container import ServiceContainer
from app.services.layer_service import LayerService
from app.utils.spectree_config import api

layers_bp = Blueprint("layers", __name__, url_prefix="/layers")


@layers_bp.route("", methods=["GET"])
@api.validate(resp=SpectreeResponse(HTTP_200=LayerListResponse))
@inject
def list_layers(
    layer_service: LayerService = Provide[ServiceContainer.layer_service],
) -> Any:
    """Every layer in its order, with how many notes and photos each holds."""
    layers = [LayerResponse.of(view) for view in layer_service.list_layers()]
    return LayerListResponse(layers=layers).model_dump(mode="json")


@layers_bp.route("", methods=["POST"])
@api.validate(
    json=LayerRequest,
    resp=SpectreeResponse(HTTP_201=LayerResponse, HTTP_409=ApiErrorResponseSchema),
)
@inject
def create_layer(
    layer_service: LayerService = Provide[ServiceContainer.layer_service],
) -> Any:
    """Make a layer, placed last: 409 when another layer has its name."""
    data = LayerRequest.model_validate(request.get_json())
    view = layer_service.create_layer(data.name, data.colour)
    return LayerResponse.of(view).model_dump(mode="json"), 201


@layers_bp.route("/<int:layer_id>", methods=["PUT"])
@api.validate(
    json=LayerRequest,
    resp=SpectreeResponse(
        HTTP_200=LayerResponse,
        HTTP_404=ApiErrorResponseSchema,
        HTTP_409=ApiErrorResponseSchema,
    ),
)
@inject
def update_layer(
    layer_id: int,
    layer_service: LayerService = Provide[ServiceContainer.layer_service],
) -> Any:
    """Rename and recolour a layer: 409 when another layer has the name."""
    data = LayerRequest.model_validate(request.get_json())
    view = layer_service.update_layer(layer_id, data.name, data.colour)
    return LayerResponse.of(view).model_dump(mode="json")


@layers_bp.route("/<int:layer_id>", methods=["DELETE"])
@api.validate(resp=SpectreeResponse("HTTP_204", HTTP_404=ApiErrorResponseSchema))
@inject
def delete_layer(
    layer_id: int,
    layer_service: LayerService = Provide[ServiceContainer.layer_service],
) -> Any:
    """Delete a layer with every note in it."""
    layer_service.delete_layer(layer_id)
    return "", 204
