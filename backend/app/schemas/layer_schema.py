"""Schemas for /api/layers: the owner's layers."""

from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from app.services.layer_service import LayerView

LayerName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
Colour = Annotated[
    str,
    Field(
        pattern=r"^#[0-9a-f]{6}$",
        description="The colour its notes are drawn in, #rrggbb in lowercase",
        examples=["#d64545"],
    ),
]


class LayerRequest(BaseModel):
    """A layer's name and colour, to make it or to change them."""

    name: LayerName = Field(
        description="The layer's name; no two layers share one",
        examples=["Lekkage badkamer"],
    )
    colour: Colour


class LayerResponse(BaseModel):
    """A layer, with how many notes and photos deleting it would delete."""

    id: int = Field(description="The layer's id")
    name: str = Field(description="The layer's name")
    colour: str = Field(
        description="The colour its notes are drawn in, #rrggbb in lowercase"
    )
    sort_order: int = Field(
        description="The layer's place in the list of layers, lowest first"
    )
    note_count: int = Field(description="How many notes the layer holds")
    photo_count: int = Field(description="How many photos its notes hold")

    @classmethod
    def of(cls, view: LayerView) -> "LayerResponse":
        layer = view.layer
        return cls(
            id=layer.id,
            name=layer.name,
            colour=layer.colour,
            sort_order=layer.sort_order,
            note_count=view.note_count,
            photo_count=view.photo_count,
        )


class LayerListResponse(BaseModel):
    """Every layer, in its order."""

    layers: list[LayerResponse] = Field(description="The layers, lowest order first")
