"""Layers: the owner's groups of notes, in their order."""

from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.exceptions import RecordNotFoundException, ResourceConflictException
from app.models.layer import Layer
from app.models.note import Note
from app.models.photo import Photo
from app.services.photo_service import PhotoService


@dataclass(frozen=True)
class LayerView:
    """A Layer, with how many Notes and Photos deleting it would delete."""

    layer: Layer
    note_count: int
    photo_count: int


class LayerService:
    """Making, changing and deleting Layers."""

    def __init__(self, db_session: Session, photo_service: PhotoService) -> None:
        self.db_session = db_session
        self.photo_service = photo_service

    def list_layers(self) -> list[LayerView]:
        """Every Layer, lowest sort order first, with its numbers of Notes and Photos."""
        note_count = (
            select(func.count(Note.id))
            .where(Note.layer_id == Layer.id)
            .correlate(Layer)
            .scalar_subquery()
        )
        photo_count = (
            select(func.count(Photo.id))
            .join(Photo.note)
            .where(Note.layer_id == Layer.id)
            .correlate(Layer)
            .scalar_subquery()
        )
        rows = self.db_session.execute(
            select(
                Layer, note_count.label("notes"), photo_count.label("photos")
            ).order_by(Layer.sort_order, Layer.id)
        )
        return [LayerView(row.Layer, row.notes, row.photos) for row in rows]

    def create_layer(self, name: str, colour: str) -> LayerView:
        """Make a Layer, placed after every other.

        Raises:
            ResourceConflictException: Another Layer has the name.
        """
        self._check_name_free(name, None)
        last = self.db_session.scalar(select(func.max(Layer.sort_order)))
        layer = Layer(name=name, colour=colour, sort_order=(last or 0) + 1)
        self.db_session.add(layer)
        self.db_session.flush()
        return LayerView(layer, 0, 0)

    def update_layer(self, layer_id: int, name: str, colour: str) -> LayerView:
        """Rename and recolour a Layer.

        Raises:
            RecordNotFoundException: No Layer has ``layer_id``.
            ResourceConflictException: Another Layer has the name.
        """
        layer = self._get(layer_id)
        self._check_name_free(name, layer_id)
        layer.name = name
        layer.colour = colour
        self.db_session.flush()
        return LayerView(
            layer, self._note_count(layer_id), self._photo_count(layer_id)
        )

    def delete_layer(self, layer_id: int) -> None:
        """Delete a Layer with every Note in it, and their Photos' files.

        Raises:
            RecordNotFoundException: No Layer has ``layer_id``.
        """
        layer = self._get(layer_id)
        self.photo_service.delete_files_of_layer(layer_id)
        self.db_session.delete(layer)
        self.db_session.flush()

    def _get(self, layer_id: int) -> Layer:
        layer = self.db_session.get(Layer, layer_id)
        if layer is None:
            raise RecordNotFoundException("Layer", layer_id)
        return layer

    def _check_name_free(self, name: str, layer_id: int | None) -> None:
        other = self.db_session.scalar(select(Layer.id).where(Layer.name == name))
        if other is not None and other != layer_id:
            raise ResourceConflictException("Layer", f"name {name}")

    def _note_count(self, layer_id: int) -> int:
        return self.db_session.scalar(
            select(func.count(Note.id)).where(Note.layer_id == layer_id)
        ) or 0

    def _photo_count(self, layer_id: int) -> int:
        return self.db_session.scalar(
            select(func.count(Photo.id))
            .join(Photo.note)
            .where(Note.layer_id == layer_id)
        ) or 0
