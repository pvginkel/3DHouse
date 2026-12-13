"""Photos: the images the owner uploads to notes, kept with resized copies."""

from dataclasses import dataclass
from functools import partial
from io import BytesIO
from uuid import uuid4

from PIL import Image, ImageFile, ImageOps
from pillow_heif import register_heif_opener
from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import Session

from app.exceptions import InvalidOperationException, RecordNotFoundException
from app.models.note import Note
from app.models.photo import Photo, PhotoCopy, copy_key, file_keys
from app.services.s3_service import S3Service
from app.utils.after_commit import after_commit

register_heif_opener()

# What a phone's camera or a screenshot gives, as Pillow names the formats:
# HEIF is the container of a camera's HEIC file.
_FORMATS = {"JPEG", "PNG", "HEIF"}

# The longest side of each copy in pixels, the view first: each copy is made
# from the one before it. A smaller photo is never enlarged.
_COPY_SIZES = {PhotoCopy.VIEW: 2048, PhotoCopy.THUMBNAIL: 320}


@dataclass(frozen=True)
class _Upright:
    """An uploaded photo, read: its size upright and its copies, as JPEG."""

    content_type: str | None
    width: int
    height: int
    copies: dict[PhotoCopy, bytes]


class PhotoService:
    """Adding, reading and deleting the Photos of Notes, and their files.

    A Photo's files are deleted from the bucket once the transaction that
    deletes its row has committed, so a delete that is rolled back keeps them.
    """

    def __init__(self, db_session: Session, s3_service: S3Service) -> None:
        self.db_session = db_session
        self.s3_service = s3_service

    def add_photo(self, note_id: int, data: bytes) -> Photo:
        """Add a photo to a Note, after every other of its Photos.

        ``data`` is kept as uploaded. The copies are turned upright by its
        EXIF orientation and carry no EXIF data; the Photo's size is its
        size upright.

        Raises:
            InvalidOperationException: ``data`` is no JPEG, PNG or HEIC image
                that can be read.
            RecordNotFoundException: No Note has ``note_id``.
        """
        upright = _read(data, f"add a photo to note {note_id}")
        # The Note's row lock holds its next position until the commit, so
        # photos added to one Note at once never take the same one.
        note = self.db_session.scalar(
            select(Note).where(Note.id == note_id).with_for_update()
        )
        if note is None:
            raise RecordNotFoundException("Note", note_id)
        last = self.db_session.scalar(
            select(func.max(Photo.position)).where(Photo.note_id == note_id)
        )
        photo = Photo(
            note=note,
            position=(last or 0) + 1,
            storage_key=f"photos/{uuid4().hex}",
            width=upright.width,
            height=upright.height,
        )
        self.db_session.add(photo)
        self.db_session.flush()
        self.s3_service.upload_file(
            BytesIO(data), photo.storage_key, upright.content_type
        )
        for copy, jpeg in upright.copies.items():
            self.s3_service.upload_file(
                BytesIO(jpeg), copy_key(photo.storage_key, copy), "image/jpeg"
            )
        return photo

    def get_copy(self, photo_id: int, copy: PhotoCopy) -> bytes:
        """A Photo's ``copy``, a JPEG.

        Raises:
            RecordNotFoundException: No Photo has ``photo_id``.
        """
        key = copy_key(self._get(photo_id).storage_key, copy)
        return self.s3_service.download_file(key).getvalue()

    def delete_photo(self, photo_id: int) -> None:
        """Delete a Photo, and its files once the delete has committed.

        Its Note's other Photos keep their order.

        Raises:
            RecordNotFoundException: No Photo has ``photo_id``.
        """
        photo = self._get(photo_id)
        self._delete_files_after_commit(file_keys(photo.storage_key))
        self.db_session.delete(photo)
        self.db_session.flush()

    def delete_files_of_note(self, note_id: int) -> None:
        """Delete the files of a Note's Photos once the Note's delete has committed.

        Called before the Note is deleted: its Photos' rows go with it, by
        the database's cascade, without being loaded.
        """
        self._delete_files_of(Note.id == note_id)

    def delete_files_of_layer(self, layer_id: int) -> None:
        """Delete the files of a Layer's Photos once the Layer's delete has committed.

        Called before the Layer is deleted, as :meth:`delete_files_of_note` is.
        """
        self._delete_files_of(Note.layer_id == layer_id)

    def _delete_files_of(self, notes: ColumnElement[bool]) -> None:
        # Locking the Notes first waits for a photo being added to one of
        # them, so that its files are among those collected.
        self.db_session.execute(select(Note.id).where(notes).with_for_update())
        storage_keys = self.db_session.scalars(
            select(Photo.storage_key).join(Photo.note).where(notes)
        )
        keys = [key for storage_key in storage_keys for key in file_keys(storage_key)]
        if keys:
            self._delete_files_after_commit(keys)

    def _delete_files_after_commit(self, keys: list[str]) -> None:
        after_commit(partial(self._delete_files, keys))

    def _delete_files(self, keys: list[str]) -> None:
        for key in keys:
            self.s3_service.delete_file(key)

    def _get(self, photo_id: int) -> Photo:
        photo = self.db_session.get(Photo, photo_id)
        if photo is None:
            raise RecordNotFoundException("Photo", photo_id)
        return photo


def _read(data: bytes, operation: str) -> _Upright:
    """Read an uploaded photo and make its copies.

    Raises:
        InvalidOperationException: ``data`` is no JPEG, PNG or HEIC image
            that can be read.
    """
    image = _open(data, operation)
    upright = ImageOps.exif_transpose(image).convert("RGB")
    width, height = upright.size
    icc_profile = image.info.get("icc_profile")
    # Nothing of the photo's metadata goes into a copy but its colour profile:
    # its EXIF data holds where a phone took it.
    upright.info.clear()
    copies: dict[PhotoCopy, bytes] = {}
    for copy, size in _COPY_SIZES.items():
        upright.thumbnail((size, size))
        jpeg = BytesIO()
        upright.save(jpeg, "JPEG", quality=85, icc_profile=icc_profile)
        copies[copy] = jpeg.getvalue()
    return _Upright(image.get_format_mimetype(), width, height, copies)


def _open(data: bytes, operation: str) -> ImageFile.ImageFile:
    try:
        image = Image.open(BytesIO(data))
        if image.format in _FORMATS:
            image.load()
    except Image.DecompressionBombError as e:
        raise InvalidOperationException(
            operation, "the image has more pixels than the server reads"
        ) from e
    except (OSError, SyntaxError, ValueError) as e:
        raise InvalidOperationException(operation, "the file is no readable image") from e
    if image.format not in _FORMATS:
        raise InvalidOperationException(
            operation, f"the file is {image.format}, and a photo is JPEG, PNG or HEIC"
        )
    return image
