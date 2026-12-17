"""Schemas for /api/notes: the owner's notes, pinned to faces of the house."""

from typing import Annotated

from pydantic import BaseModel, Field, FiniteFloat, StringConstraints

from app.models.measurement import Measurement
from app.models.note import Note
from app.models.side import Side
from app.schemas.photo_schema import CopyUrl, PhotoResponse, copy_url

NoteTitle = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]


class AnchorSchema(BaseModel):
    """A spot on a face of a house.yaml element: where a note is pinned.

    Its shape is checked, never the house: an element the house does not hold
    is stored as it is, and the site shows the note as lost.
    """

    element: str = Field(
        min_length=1,
        max_length=100,
        description="The id of the house.yaml element",
        examples=["keuken-raam"],
    )
    side: Side = Field(
        description=(
            "Which face: left or right of a wall's or an opening's from→to, "
            "a slab's or a roof's top or underside"
        )
    )
    x: FiniteFloat = Field(description="Where on the face, cm, in the face's frame")
    y: FiniteFloat = Field(description="Where on the face, cm, in the face's frame")


class PointSchema(BaseModel):
    """A point in plan centimetres, z up."""

    x: FiniteFloat
    y: FiniteFloat
    z: FiniteFloat


class SavedViewSchema(BaseModel):
    """The camera as the owner saved it with a note."""

    eye: PointSchema = Field(description="Where the camera stood")
    target: PointSchema = Field(description="The point it looked at")
    standing: bool = Field(
        description="Whether it stood inside the house looking around, or orbited it"
    )


class MeasurementSchema(BaseModel):
    """A saved ruler measurement: its far end; its near end is the note's anchor."""

    far_end: AnchorSchema = Field(description="The measurement's far end")


class NoteCreateRequest(BaseModel):
    """A note to place: a saved measurement when it has a measurement."""

    layer_id: int = Field(description="The layer the note goes in")
    title: NoteTitle = Field(description="The note's heading")
    text: str = Field("", description="What the owner wrote; may be empty")
    anchor: AnchorSchema = Field(description="Where the note is pinned")
    view: SavedViewSchema | None = Field(None, description="The saved view, if any")
    measurement: MeasurementSchema | None = Field(
        None, description="The far end, for a saved measurement"
    )


class NoteUpdateRequest(BaseModel):
    """A note as it is to be: every field the owner can change, all at once.

    A saved measurement's two ends, ``anchor`` and ``measurement.far_end``,
    are replaced together. ``measurement`` is set on a saved measurement and
    null on any other note: an edit never makes a note one or unmakes it.
    """

    layer_id: int = Field(description="The layer the note is in")
    title: NoteTitle = Field(description="The note's heading")
    text: str = Field(description="What the owner wrote; may be empty")
    anchor: AnchorSchema = Field(description="Where the note is pinned")
    view: SavedViewSchema | None = Field(description="The saved view, null for none")
    measurement: MeasurementSchema | None = Field(
        description="The far end of a saved measurement, null for any other note"
    )


class NoteResponse(BaseModel):
    """A note, with its anchor, its saved view, its measurement and its photos."""

    id: int = Field(description="The note's id")
    layer_id: int = Field(description="The layer the note is in")
    title: str = Field(description="The note's heading")
    text: str = Field(description="What the owner wrote; may be empty")
    anchor: AnchorSchema = Field(description="Where the note is pinned")
    view: SavedViewSchema | None = Field(description="The saved view, null for none")
    measurement: MeasurementSchema | None = Field(
        description="The far end of a saved measurement, null for any other note"
    )
    photos: list[PhotoResponse] = Field(
        description="Its photos in their next/previous order: upload order"
    )

    @classmethod
    def of(cls, note: Note, url: CopyUrl = copy_url) -> "NoteResponse":
        return cls(
            id=note.id,
            layer_id=note.layer_id,
            title=note.title,
            text=note.text,
            anchor=AnchorSchema(
                element=note.anchor_element,
                side=note.anchor_side,
                x=note.anchor_x,
                y=note.anchor_y,
            ),
            view=_view_of(note),
            measurement=_measurement_of(note.measurement),
            photos=[PhotoResponse.of(photo, url) for photo in note.photos],
        )


def _view_of(note: Note) -> SavedViewSchema | None:
    # The database holds the view's seven columns all set or all null.
    if note.view_standing is None:
        return None
    return SavedViewSchema.model_validate(
        {
            "eye": {"x": note.view_eye_x, "y": note.view_eye_y, "z": note.view_eye_z},
            "target": {
                "x": note.view_target_x,
                "y": note.view_target_y,
                "z": note.view_target_z,
            },
            "standing": note.view_standing,
        }
    )


def _measurement_of(measurement: Measurement | None) -> MeasurementSchema | None:
    if measurement is None:
        return None
    return MeasurementSchema(
        far_end=AnchorSchema(
            element=measurement.far_end_element,
            side=measurement.far_end_side,
            x=measurement.far_end_x,
            y=measurement.far_end_y,
        )
    )


class NoteListResponse(BaseModel):
    """Every note, in the order they were placed."""

    notes: list[NoteResponse] = Field(description="The notes, oldest first")
