"""Schemas for the owner's /api/share-links and for /api/share, what a link opens."""

from datetime import date
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from app.models.layer import Layer
from app.models.photo import PhotoCopy
from app.schemas.note_schema import NoteResponse
from app.schemas.photo_schema import CopyUrl
from app.services.share_link_service import NewShareLink, Share, ShareLinkView

ShareLinkName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]


class ShareLinkRequest(BaseModel):
    """A share link's name, expiry date and layers, to make it or to change them."""

    name: ShareLinkName = Field(
        description="What the owner calls the link; never shown to its holder",
        examples=["Loodgieter, lekkage badkamer"],
    )
    expiry_date: date = Field(
        description=(
            "The link's last day, today or later: it opens until midnight at "
            "its end, Amsterdam time"
        ),
        examples=["2026-12-31"],
    )
    layer_ids: list[int] = Field(
        min_length=1, description="The layers the link covers, at least one"
    )


class ShareLinkResponse(BaseModel):
    """A share link as the owner sees it: never with its token."""

    id: int = Field(description="The link's id")
    name: str = Field(description="What the owner calls the link")
    expiry_date: date = Field(
        description=(
            "The link's last day: it opens until midnight at its end, Amsterdam time"
        )
    )
    expired: bool = Field(description="Whether the link's expiry date has passed")
    layer_ids: list[int] = Field(
        description="The layers it covers, in their order; none once all are deleted"
    )

    @classmethod
    def of(cls, view: ShareLinkView) -> "ShareLinkResponse":
        link = view.share_link
        return cls(
            id=link.id,
            name=link.name,
            expiry_date=link.expiry_date,
            expired=view.expired,
            layer_ids=view.layer_ids,
        )


class NewShareLinkResponse(BaseModel):
    """A share link just made, with its token: the one response that carries it."""

    share_link: ShareLinkResponse = Field(description="The link")
    token: str = Field(
        description=(
            "The link's token, which its address /s/<token> carries; kept nowhere"
        )
    )

    @classmethod
    def of(cls, new: NewShareLink) -> "NewShareLinkResponse":
        return cls(share_link=ShareLinkResponse.of(new.view), token=new.token)


class ShareLinkListResponse(BaseModel):
    """Every share link, expired ones included."""

    share_links: list[ShareLinkResponse] = Field(
        description="The links, in the order they were made"
    )


class SharedLayerResponse(BaseModel):
    """A layer as a share link covers it: what its holder sees of it."""

    id: int = Field(description="The layer's id")
    name: str = Field(description="The layer's name")
    colour: str = Field(
        description="The colour its notes are drawn in, #rrggbb in lowercase"
    )
    sort_order: int = Field(
        description="The layer's place in the list of layers, lowest first"
    )

    @classmethod
    def of(cls, layer: Layer) -> "SharedLayerResponse":
        return cls(
            id=layer.id,
            name=layer.name,
            colour=layer.colour,
            sort_order=layer.sort_order,
        )


class ShareResponse(BaseModel):
    """What a share link opens, read-only: its layers and their notes.

    Its photos' copies are served under the link's token; a photo as
    uploaded never is.
    """

    layers: list[SharedLayerResponse] = Field(
        description="The link's layers, lowest order first"
    )
    notes: list[NoteResponse] = Field(
        description="The notes of those layers, oldest first"
    )

    @classmethod
    def of(cls, share: Share, token: str) -> "ShareResponse":
        return cls(
            layers=[SharedLayerResponse.of(layer) for layer in share.layers],
            notes=[
                NoteResponse.of(note, share_copy_url(token)) for note in share.notes
            ],
        )


def share_copy_url(token: str) -> CopyUrl:
    """The paths a share link's holder gets its photos' copies from, under its token."""

    def url(photo_id: int, copy: PhotoCopy) -> str:
        return f"/api/share/{token}/photos/{photo_id}/{copy}"

    return url
