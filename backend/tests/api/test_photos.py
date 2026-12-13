"""/api/notes/<id>/photos and /api/photos: the photos of the owner's notes."""

import threading
from io import BytesIO
from typing import Any

import pytest
from flask import Flask
from flask.testing import FlaskClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.database import scoped_session
from app.models.photo import Photo, PhotoCopy, file_keys
from app.services.container import ServiceContainer
from tests.conftest import sign_in
from tests.photo_files import gif, looks_upright, metadata_of, photo, size_of

_ENDPOINTS = [
    ("post", "/api/notes/1/photos"),
    ("get", "/api/photos/1/view"),
    ("get", "/api/photos/1/thumbnail"),
    ("delete", "/api/photos/1"),
]

pytestmark = pytest.mark.usefixtures("photo_files")


def _make_layer(client: FlaskClient, name: str = "Lekkage badkamer") -> int:
    response = client.post("/api/layers", json={"name": name, "colour": "#d64545"})
    assert response.status_code == 201
    return response.get_json()["id"]


def _place(client: FlaskClient, layer_id: int, title: str = "Vochtplek") -> int:
    anchor = {"element": "test-muur", "side": "left", "x": 60, "y": 140}
    response = client.post(
        "/api/notes", json={"layer_id": layer_id, "title": title, "anchor": anchor}
    )
    assert response.status_code == 201
    return response.get_json()["id"]


@pytest.fixture
def note_id(client: FlaskClient) -> int:
    return _place(client, _make_layer(client))


def _upload(client: FlaskClient, note_id: int, data: bytes, name: str = "IMG_0001.JPG"):
    return client.post(
        f"/api/notes/{note_id}/photos",
        data={"file": (BytesIO(data), name)},
        content_type="multipart/form-data",
    )


def _add(client: FlaskClient, note_id: int, data: bytes | None = None) -> dict[str, Any]:
    response = _upload(client, note_id, photo() if data is None else data)
    assert response.status_code == 201
    return response.get_json()


def _photos_of(client: FlaskClient, note_id: int) -> list[dict[str, Any]]:
    notes = client.get("/api/notes").get_json()["notes"]
    return next(note["photos"] for note in notes if note["id"] == note_id)


def _in_bucket(container: ServiceContainer, keys: list[str]) -> list[bool]:
    s3_service = container.s3_service()
    return [s3_service.file_exists(key) for key in keys]


class TestPhotosApi:
    # -- POST /api/notes/<id>/photos ---------------------------------------

    def test_add_photo(self, client: FlaskClient, note_id: int):
        response = _upload(client, note_id, photo(6, size=(3000, 2000)))

        assert response.status_code == 201
        body = response.get_json()
        assert isinstance(body["id"], int)
        assert body == {
            "id": body["id"],
            "width": 3000,
            "height": 2000,
            "view_url": f"/api/photos/{body['id']}/view",
            "thumbnail_url": f"/api/photos/{body['id']}/thumbnail",
        }
        assert _photos_of(client, note_id) == [body]

    def test_add_photo_as_heic(self, client: FlaskClient, note_id: int):
        response = _upload(client, note_id, photo(6, "HEIF"), "IMG_0002.HEIC")

        assert response.status_code == 201
        body = response.get_json()
        assert (body["width"], body["height"]) == (600, 400)
        view = client.get(body["view_url"])
        assert looks_upright(view.data)

    def test_add_photos_in_turn(self, client: FlaskClient, note_id: int):
        added = [_add(client, note_id, photo(orientation)) for orientation in (1, 6, 8)]

        assert _photos_of(client, note_id) == added

    def test_add_photos_to_one_note_at_once(self, committed_app: Flask):
        """Photos sent to one note at once all arrive, each in a place of its own."""
        client = committed_app.test_client()
        note_id = _place(client, _make_layer(client))
        start = threading.Barrier(4)
        statuses: list[int] = []

        def upload(orientation: int) -> None:
            start.wait()
            response = _upload(committed_app.test_client(), note_id, photo(orientation))
            statuses.append(response.status_code)

        threads = [threading.Thread(target=upload, args=(o,)) for o in (1, 3, 6, 8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        assert statuses == [201] * 4
        with scoped_session(committed_app.container) as session:
            positions = session.scalars(
                select(Photo.position).where(Photo.note_id == note_id)
            ).all()
        assert sorted(positions) == [1, 2, 3, 4]
        assert client.delete(f"/api/notes/{note_id}").status_code == 204

    def test_add_photo_to_a_note_that_does_not_exist(self, client: FlaskClient):
        response = _upload(client, 999999, photo())

        assert response.status_code == 404
        assert response.get_json()["error"] == "Note 999999 was not found"

    def test_add_photo_refuses_a_file_that_is_no_image(
        self, client: FlaskClient, note_id: int
    ):
        response = _upload(client, note_id, b"Dit is geen foto", "notities.txt")

        assert response.status_code == 409
        assert response.get_json()["error"] == (
            f"Cannot add a photo to note {note_id} because the file is no readable image"
        )
        assert _photos_of(client, note_id) == []

    def test_add_photo_refuses_another_format(self, client: FlaskClient, note_id: int):
        response = _upload(client, note_id, gif(), "animatie.gif")

        assert response.status_code == 409
        assert response.get_json()["error"] == (
            f"Cannot add a photo to note {note_id} because the file is GIF, and a "
            "photo is JPEG, PNG or HEIC"
        )

    def test_add_photo_without_a_file(self, client: FlaskClient, note_id: int):
        response = client.post(
            f"/api/notes/{note_id}/photos",
            data={"other": "x"},
            content_type="multipart/form-data",
        )

        assert response.status_code == 400
        assert _photos_of(client, note_id) == []

    def test_add_photo_not_as_a_form(self, client: FlaskClient, note_id: int):
        response = client.post(f"/api/notes/{note_id}/photos", json={"file": "x"})

        assert response.status_code == 400
        assert response.get_json()["error"] == (
            "No photo in the request: it goes in the form's file field"
        )

    def test_add_photo_larger_than_a_request_may_carry(
        self,
        app: Flask,
        client: FlaskClient,
        note_id: int,
        monkeypatch: pytest.MonkeyPatch,
    ):
        data = photo(size=(3000, 2000))
        monkeypatch.setitem(app.config, "MAX_CONTENT_LENGTH", len(data) // 2)

        response = _upload(client, note_id, data)

        assert response.status_code == 413
        assert _photos_of(client, note_id) == []

    # -- GET /api/photos/<id>/view, /thumbnail -----------------------------

    @pytest.mark.parametrize(
        ("copy", "size"), [(PhotoCopy.VIEW, (2048, 1365)), (PhotoCopy.THUMBNAIL, (320, 213))]
    )
    def test_get_copy(
        self,
        client: FlaskClient,
        note_id: int,
        copy: PhotoCopy,
        size: tuple[int, int],
    ):
        added = _add(client, note_id, photo(6, size=(3000, 2000)))

        response = client.get(f"/api/photos/{added['id']}/{copy}")

        assert response.status_code == 200
        assert response.mimetype == "image/jpeg"
        assert response.headers["Cache-Control"] == "private, max-age=31536000, immutable"
        assert size_of(response.data) == size
        assert looks_upright(response.data)
        assert metadata_of(response.data) == {}

    @pytest.mark.parametrize("copy", list(PhotoCopy))
    def test_get_copy_of_a_photo_that_does_not_exist(
        self, client: FlaskClient, copy: PhotoCopy
    ):
        response = client.get(f"/api/photos/999999/{copy}")

        assert response.status_code == 404
        assert response.get_json()["error"] == "Photo 999999 was not found"

    # -- DELETE /api/photos/<id> -------------------------------------------

    def test_delete_photo(self, client: FlaskClient, note_id: int):
        first, doomed, last = (_add(client, note_id) for _ in "123")

        response = client.delete(f"/api/photos/{doomed['id']}")

        assert response.status_code == 204
        assert response.data == b""
        assert _photos_of(client, note_id) == [first, last]
        assert client.get(doomed["view_url"]).status_code == 404

    def test_delete_photo_deletes_its_files(
        self,
        client: FlaskClient,
        session: Session,
        container: ServiceContainer,
        note_id: int,
    ):
        doomed = _add(client, note_id)
        keys = file_keys(session.get(Photo, doomed["id"]).storage_key)
        assert _in_bucket(container, keys) == [True] * 3

        client.delete(f"/api/photos/{doomed['id']}")

        assert _in_bucket(container, keys) == [False] * 3

    def test_delete_photo_that_does_not_exist(self, client: FlaskClient):
        response = client.delete("/api/photos/999999")

        assert response.status_code == 404

    # -- The owner's login -------------------------------------------------

    @pytest.mark.parametrize(("method", "path"), _ENDPOINTS)
    def test_without_login(self, oidc_client: Any, method: str, path: str):
        response = getattr(oidc_client, method)(path)

        assert response.status_code == 401

    @pytest.mark.parametrize(("method", "path"), _ENDPOINTS)
    def test_without_the_owners_role(
        self,
        oidc_client: Any,
        generate_test_jwt: Any,
        test_settings: Settings,
        method: str,
        path: str,
    ):
        sign_in(oidc_client, test_settings, generate_test_jwt(roles=["editor"]))

        response = getattr(oidc_client, method)(path)

        assert response.status_code == 403

    def test_with_the_owners_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        sign_in(oidc_client, test_settings, generate_test_jwt(roles=["admin"]))
        added = _add(oidc_client, _place(oidc_client, _make_layer(oidc_client)))

        response = oidc_client.get(added["thumbnail_url"])

        assert response.status_code == 200
        assert oidc_client.delete(f"/api/photos/{added['id']}").status_code == 204
