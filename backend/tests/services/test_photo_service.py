"""PhotoService: the photos of the owner's notes, and their files in the bucket."""

import pytest
from PIL import Image
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.exceptions import InvalidOperationException, RecordNotFoundException
from app.models.layer import Layer
from app.models.note import Note
from app.models.photo import Photo, PhotoCopy, copy_key, file_keys
from app.models.side import Side
from app.services.container import ServiceContainer
from app.services.photo_service import PhotoService
from app.services.s3_service import S3Service
from app.utils.after_commit import run_after_commit_callbacks
from tests.photo_files import (
    ORIENTATIONS,
    gif,
    looks_upright,
    metadata_of,
    photo,
    size_of,
    srgb_profile,
)


@pytest.fixture
def photo_service(container: ServiceContainer) -> PhotoService:
    return container.photo_service()


@pytest.fixture
def s3_service(container: ServiceContainer) -> S3Service:
    return container.s3_service()


@pytest.fixture
def lekkage(session: Session) -> Layer:
    layer = Layer(name="Lekkage badkamer", colour="#d64545", sort_order=1)
    session.add(layer)
    session.flush()
    return layer


@pytest.fixture
def correcties(session: Session) -> Layer:
    layer = Layer(name="Correcties", colour="#2f6fd1", sort_order=2)
    session.add(layer)
    session.flush()
    return layer


def _note(session: Session, layer: Layer, title: str = "Vochtplek") -> Note:
    note = Note(
        layer=layer,
        title=title,
        text="",
        anchor_element="test-muur",
        anchor_side=Side.LEFT,
        anchor_x=60.0,
        anchor_y=140.0,
    )
    session.add(note)
    session.flush()
    return note


def _half(data: bytes) -> bytes:
    """A file cut off halfway, as an upload that broke off."""
    return data[: len(data) // 2]


def _stored(s3_service: S3Service, key: str) -> bytes:
    return s3_service.download_file(key).getvalue()


def _in_bucket(s3_service: S3Service, photo: Photo) -> list[bool]:
    return [s3_service.file_exists(key) for key in file_keys(photo.storage_key)]


@pytest.mark.usefixtures("photo_files")
class TestPhotoService:
    # -- add_photo ---------------------------------------------------------

    def test_add_photo_keeps_it_as_uploaded(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
    ):
        note = _note(session, lekkage)
        data = photo(6)

        added = photo_service.add_photo(note.id, data)

        assert session.get(Photo, added.id) is added
        assert added.note_id == note.id
        assert added.position == 1
        assert added.storage_key.startswith("photos/")
        assert _stored(s3_service, added.storage_key) == data
        metadata = s3_service.get_file_metadata(added.storage_key)
        assert metadata["content_type"] == "image/jpeg"

    @pytest.mark.parametrize("image_format", ["JPEG", "HEIF"])
    @pytest.mark.parametrize("orientation", ORIENTATIONS)
    def test_add_photo_turns_its_copies_upright(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
        image_format: str,
        orientation: int,
    ):
        note = _note(session, lekkage)

        added = photo_service.add_photo(
            note.id, photo(orientation, image_format, size=(3000, 2000))
        )

        assert (added.width, added.height) == (3000, 2000)
        view = _stored(s3_service, copy_key(added.storage_key, PhotoCopy.VIEW))
        thumbnail = _stored(
            s3_service, copy_key(added.storage_key, PhotoCopy.THUMBNAIL)
        )
        assert size_of(view) == (2048, 1365)
        assert size_of(thumbnail) == (320, 213)
        for copy in (view, thumbnail):
            assert looks_upright(copy)
            assert metadata_of(copy) == {}

    def test_add_photo_of_a_portrait(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
    ):
        note = _note(session, lekkage)

        added = photo_service.add_photo(note.id, photo(6, size=(1512, 2016)))

        assert (added.width, added.height) == (1512, 2016)
        view = _stored(s3_service, copy_key(added.storage_key, PhotoCopy.VIEW))
        thumbnail = _stored(
            s3_service, copy_key(added.storage_key, PhotoCopy.THUMBNAIL)
        )
        assert size_of(view) == (1512, 2016)
        assert size_of(thumbnail) == (240, 320)
        assert looks_upright(view)
        assert looks_upright(thumbnail)

    def test_add_photo_as_png(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
    ):
        note = _note(session, lekkage)
        data = photo(8, "PNG")

        added = photo_service.add_photo(note.id, data)

        assert (added.width, added.height) == (600, 400)
        assert _stored(s3_service, added.storage_key) == data
        assert s3_service.get_file_metadata(added.storage_key)["content_type"] == (
            "image/png"
        )
        view = _stored(s3_service, copy_key(added.storage_key, PhotoCopy.VIEW))
        assert looks_upright(view)
        assert metadata_of(view) == {}

    def test_add_photo_as_heic_keeps_it_as_uploaded(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
    ):
        note = _note(session, lekkage)
        data = photo(6, "HEIF")

        added = photo_service.add_photo(note.id, data)

        assert _stored(s3_service, added.storage_key) == data
        assert s3_service.get_file_metadata(added.storage_key)["content_type"] == (
            "image/heic"
        )

    def test_add_photo_keeps_its_colour_profile_in_the_copies(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
    ):
        note = _note(session, lekkage)
        profile = srgb_profile()

        added = photo_service.add_photo(note.id, photo(6, icc_profile=profile))

        for copy in PhotoCopy:
            stored = _stored(s3_service, copy_key(added.storage_key, copy))
            assert metadata_of(stored) == {"icc_profile": profile}

    def test_add_photo_never_enlarges_a_small_one(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
    ):
        note = _note(session, lekkage)

        added = photo_service.add_photo(note.id, photo(1, size=(200, 100)))

        for copy in PhotoCopy:
            stored = _stored(s3_service, copy_key(added.storage_key, copy))
            assert size_of(stored) == (200, 100)

    def test_add_photo_places_it_last_in_its_note(
        self, session: Session, photo_service: PhotoService, lekkage: Layer
    ):
        note = _note(session, lekkage)
        other = _note(session, lekkage, "Plafond")
        first, second, third = (photo_service.add_photo(note.id, photo()) for _ in "123")
        photo_service.add_photo(other.id, photo())
        photo_service.delete_photo(second.id)

        fourth = photo_service.add_photo(note.id, photo())

        assert fourth.position == 4
        assert note.photos == [first, third, fourth]

    def test_add_photo_to_a_note_that_does_not_exist(
        self, photo_service: PhotoService
    ):
        with pytest.raises(RecordNotFoundException, match="Note 999999 was not found"):
            photo_service.add_photo(999999, photo())

    @pytest.mark.parametrize(
        "data",
        [
            b"",
            b"Dit is geen foto",
            _half(photo()),
            _half(photo(1, "HEIF")),
            _half(photo(1, "PNG")),
        ],
    )
    def test_add_photo_refuses_a_file_that_is_no_readable_image(
        self,
        session: Session,
        photo_service: PhotoService,
        lekkage: Layer,
        data: bytes,
    ):
        note = _note(session, lekkage)

        with pytest.raises(
            InvalidOperationException,
            match=f"Cannot add a photo to note {note.id} because the file is no "
            "readable image",
        ):
            photo_service.add_photo(note.id, data)
        assert session.scalars(select(Photo)).all() == []

    def test_add_photo_refuses_another_format(
        self, session: Session, photo_service: PhotoService, lekkage: Layer
    ):
        note = _note(session, lekkage)

        with pytest.raises(
            InvalidOperationException,
            match="because the file is GIF, and a photo is JPEG, PNG or HEIC",
        ):
            photo_service.add_photo(note.id, gif())

    def test_add_photo_refuses_more_pixels_than_it_reads(
        self,
        session: Session,
        photo_service: PhotoService,
        lekkage: Layer,
        monkeypatch: pytest.MonkeyPatch,
    ):
        note = _note(session, lekkage)
        monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 100_000)

        with pytest.raises(
            InvalidOperationException,
            match="because the image has more pixels than the server reads",
        ):
            photo_service.add_photo(note.id, photo(size=(600, 400)))

    # -- get_copy ----------------------------------------------------------

    @pytest.mark.parametrize("copy", list(PhotoCopy))
    def test_get_copy(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
        copy: PhotoCopy,
    ):
        added = photo_service.add_photo(_note(session, lekkage).id, photo(3))

        served = photo_service.get_copy(added.id, copy)

        assert served == _stored(s3_service, copy_key(added.storage_key, copy))

    def test_get_copy_of_a_photo_that_does_not_exist(
        self, photo_service: PhotoService
    ):
        with pytest.raises(RecordNotFoundException, match="Photo 999999 was not found"):
            photo_service.get_copy(999999, PhotoCopy.VIEW)

    # -- delete_photo ------------------------------------------------------

    def test_delete_photo(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
    ):
        note = _note(session, lekkage)
        first, doomed, last = (photo_service.add_photo(note.id, photo()) for _ in "123")

        photo_service.delete_photo(doomed.id)

        assert session.scalars(select(Photo).order_by(Photo.position)).all() == [
            first,
            last,
        ]
        assert [first.position, last.position] == [1, 3]
        assert _in_bucket(s3_service, doomed) == [True, True, True]
        run_after_commit_callbacks()
        assert _in_bucket(s3_service, doomed) == [False, False, False]
        assert _in_bucket(s3_service, first) == [True, True, True]

    def test_delete_photo_that_does_not_exist(self, photo_service: PhotoService):
        with pytest.raises(RecordNotFoundException, match="Photo 999999 was not found"):
            photo_service.delete_photo(999999)

    # -- delete_files_of_note, delete_files_of_layer -----------------------

    def test_delete_files_of_note(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
    ):
        note = _note(session, lekkage)
        other = _note(session, lekkage, "Plafond")
        doomed = [photo_service.add_photo(note.id, photo()) for _ in "12"]
        kept = photo_service.add_photo(other.id, photo())

        photo_service.delete_files_of_note(note.id)
        run_after_commit_callbacks()

        assert [_in_bucket(s3_service, photo) for photo in doomed] == [[False] * 3] * 2
        assert _in_bucket(s3_service, kept) == [True] * 3

    def test_delete_files_of_layer(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
        correcties: Layer,
    ):
        doomed = [
            photo_service.add_photo(_note(session, lekkage, title).id, photo())
            for title in ("Vochtplek", "Plafond")
        ]
        kept = photo_service.add_photo(_note(session, correcties).id, photo())

        photo_service.delete_files_of_layer(lekkage.id)
        run_after_commit_callbacks()

        assert [_in_bucket(s3_service, photo) for photo in doomed] == [[False] * 3] * 2
        assert _in_bucket(s3_service, kept) == [True] * 3

    def test_delete_files_waits_for_the_commit(
        self,
        session: Session,
        photo_service: PhotoService,
        s3_service: S3Service,
        lekkage: Layer,
    ):
        note = _note(session, lekkage)
        added = photo_service.add_photo(note.id, photo())

        photo_service.delete_files_of_note(note.id)

        assert _in_bucket(s3_service, added) == [True] * 3


class TestPhotoConstraints:
    def _photo(self, note: Note, position: int, storage_key: str) -> Photo:
        return Photo(
            note=note, position=position, storage_key=storage_key, width=4, height=3
        )

    def test_no_two_photos_of_a_note_share_a_position(
        self, session: Session, lekkage: Layer
    ):
        note = _note(session, lekkage)
        session.add_all([self._photo(note, 1, "photos/a"), self._photo(note, 1, "photos/b")])

        with pytest.raises(IntegrityError, match="uq_photos_note_id_position"):
            session.flush()

    def test_photos_of_two_notes_share_a_position(
        self, session: Session, lekkage: Layer
    ):
        note, other = _note(session, lekkage), _note(session, lekkage, "Plafond")
        session.add_all([self._photo(note, 1, "photos/a"), self._photo(other, 1, "photos/b")])

        session.flush()

    def test_no_two_photos_share_a_storage_key(self, session: Session, lekkage: Layer):
        note = _note(session, lekkage)
        session.add_all([self._photo(note, 1, "photos/a"), self._photo(note, 2, "photos/a")])

        with pytest.raises(IntegrityError, match="storage_key"):
            session.flush()

    def test_deleting_a_note_deletes_its_photos(self, session: Session, lekkage: Layer):
        note = _note(session, lekkage)
        session.add(self._photo(note, 1, "photos/a"))
        session.flush()
        session.expunge_all()

        session.delete(session.get(Note, note.id))
        session.flush()

        assert session.scalars(select(Photo)).all() == []
