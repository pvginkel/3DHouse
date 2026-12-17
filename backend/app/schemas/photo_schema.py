"""Schemas for the photos of the owner's notes."""

from collections.abc import Callable

from pydantic import BaseModel, Field
from spectree import BaseFile

from app.models.photo import Photo, PhotoCopy

# Where a photo's copy is served, from the photo's id and the copy.
CopyUrl = Callable[[int, PhotoCopy], str]


def copy_url(photo_id: int, copy: PhotoCopy) -> str:
    """The path the site gets a photo's ``copy`` from, behind the owner's login."""
    return f"/api/photos/{photo_id}/{copy}"


class PhotoUploadForm(BaseModel):
    """One photo to add to a note, as a multipart form."""

    file: BaseFile = Field(
        description="The photo as the phone gives it: JPEG, PNG or HEIC"
    )


class PhotoResponse(BaseModel):
    """A photo of a note: its size upright and where its copies are served."""

    id: int = Field(description="The photo's id")
    width: int = Field(description="Its width upright, in pixels")
    height: int = Field(description="Its height upright, in pixels")
    view_url: str = Field(description="Where its copy to view it at is served")
    thumbnail_url: str = Field(description="Where its thumbnail is served")

    @classmethod
    def of(cls, photo: Photo, url: CopyUrl = copy_url) -> "PhotoResponse":
        return cls(
            id=photo.id,
            width=photo.width,
            height=photo.height,
            view_url=url(photo.id, PhotoCopy.VIEW),
            thumbnail_url=url(photo.id, PhotoCopy.THUMBNAIL),
        )
