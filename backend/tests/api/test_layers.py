"""/api/layers: the owner's layers."""

from io import BytesIO
from typing import Any

import pytest
from flask.testing import FlaskClient
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.photo import Photo, file_keys
from app.services.container import ServiceContainer
from tests.conftest import sign_in
from tests.photo_files import photo

_ENDPOINTS = [
    ("get", "/api/layers"),
    ("post", "/api/layers"),
    ("put", "/api/layers/1"),
    ("delete", "/api/layers/1"),
]


def _make(client: FlaskClient, name: str, colour: str = "#d64545") -> dict[str, Any]:
    response = client.post("/api/layers", json={"name": name, "colour": colour})
    assert response.status_code == 201
    return response.get_json()


def _place(client: FlaskClient, layer_id: int, **fields: Any) -> dict[str, Any]:
    note = {
        "layer_id": layer_id,
        "title": "Vochtplek",
        "anchor": {"element": "test-muur", "side": "left", "x": 60, "y": 140},
        **fields,
    }
    response = client.post("/api/notes", json=note)
    assert response.status_code == 201
    return response.get_json()


def _add_photo(client: FlaskClient, note_id: int) -> dict[str, Any]:
    response = client.post(
        f"/api/notes/{note_id}/photos",
        data={"file": (BytesIO(photo()), "IMG_0001.JPG")},
        content_type="multipart/form-data",
    )
    assert response.status_code == 201
    return response.get_json()


class TestLayersApi:
    # -- GET /api/layers ---------------------------------------------------

    def test_list_layers_without_layers(self, client: FlaskClient):
        response = client.get("/api/layers")

        assert response.status_code == 200
        assert response.get_json() == {"layers": []}

    def test_list_layers_in_their_order_with_their_note_counts(
        self, client: FlaskClient
    ):
        lekkage = _make(client, "Lekkage badkamer", "#d64545")
        leeg = _make(client, "Leeg", "#8a8a8a")
        _place(client, lekkage["id"])
        _place(client, lekkage["id"])

        response = client.get("/api/layers")

        assert response.status_code == 200
        assert response.get_json() == {
            "layers": [
                {
                    "id": lekkage["id"],
                    "name": "Lekkage badkamer",
                    "colour": "#d64545",
                    "sort_order": lekkage["sort_order"],
                    "note_count": 2,
                    "photo_count": 0,
                },
                {
                    "id": leeg["id"],
                    "name": "Leeg",
                    "colour": "#8a8a8a",
                    "sort_order": leeg["sort_order"],
                    "note_count": 0,
                    "photo_count": 0,
                },
            ]
        }

    @pytest.mark.usefixtures("photo_files")
    def test_list_layers_with_their_photo_counts(self, client: FlaskClient):
        lekkage = _make(client, "Lekkage badkamer")
        leeg = _make(client, "Leeg")
        for note in (_place(client, lekkage["id"]), _place(client, lekkage["id"])):
            _add_photo(client, note["id"])
        _place(client, leeg["id"])

        layers = client.get("/api/layers").get_json()["layers"]

        assert [(layer["note_count"], layer["photo_count"]) for layer in layers] == [
            (2, 2),
            (1, 0),
        ]

    # -- POST /api/layers --------------------------------------------------

    def test_create_layer(self, client: FlaskClient):
        response = client.post(
            "/api/layers", json={"name": "  Correcties ", "colour": "#2f6fd1"}
        )

        assert response.status_code == 201
        body = response.get_json()
        assert body == {
            "id": body["id"],
            "name": "Correcties",
            "colour": "#2f6fd1",
            "sort_order": body["sort_order"],
            "note_count": 0,
            "photo_count": 0,
        }
        assert isinstance(body["id"], int)

    def test_create_layer_places_it_last(self, client: FlaskClient):
        first = _make(client, "Lekkage badkamer")
        second = _make(client, "Correcties")

        assert second["sort_order"] > first["sort_order"]

    @pytest.mark.parametrize(
        "body",
        [
            {"colour": "#d64545"},
            {"name": "Maten"},
            {"name": "", "colour": "#d64545"},
            {"name": "   ", "colour": "#d64545"},
            {"name": "x" * 101, "colour": "#d64545"},
            {"name": "Maten", "colour": "#D64545"},
            {"name": "Maten", "colour": "rood"},
            {"name": "Maten", "colour": "#d6454"},
        ],
    )
    def test_create_layer_refuses_an_invalid_body(
        self, client: FlaskClient, body: dict[str, Any]
    ):
        response = client.post("/api/layers", json=body)

        assert response.status_code == 400
        assert client.get("/api/layers").get_json() == {"layers": []}

    def test_create_layer_with_a_name_taken(self, client: FlaskClient):
        _make(client, "Maten")

        response = client.post("/api/layers", json={"name": "Maten", "colour": "#8a8a8a"})

        assert response.status_code == 409
        assert response.get_json()["error"] == "A layer with name Maten already exists"

    # -- PUT /api/layers/<id> ----------------------------------------------

    def test_update_layer(self, client: FlaskClient):
        layer = _make(client, "Lekkage", "#d64545")
        _place(client, layer["id"])

        response = client.put(
            f"/api/layers/{layer['id']}",
            json={"name": "Lekkage badkamer", "colour": "#2f6fd1"},
        )

        assert response.status_code == 200
        assert response.get_json() == {
            "id": layer["id"],
            "name": "Lekkage badkamer",
            "colour": "#2f6fd1",
            "sort_order": layer["sort_order"],
            "note_count": 1,
            "photo_count": 0,
        }

    def test_update_layer_refuses_an_invalid_body(self, client: FlaskClient):
        layer = _make(client, "Maten")

        response = client.put(
            f"/api/layers/{layer['id']}", json={"name": "Maten", "colour": "groen"}
        )

        assert response.status_code == 400

    def test_update_layer_that_does_not_exist(self, client: FlaskClient):
        response = client.put(
            "/api/layers/999999", json={"name": "Maten", "colour": "#3a9a4a"}
        )

        assert response.status_code == 404
        assert response.get_json()["error"] == "Layer 999999 was not found"

    def test_update_layer_to_a_name_taken(self, client: FlaskClient):
        _make(client, "Maten")
        layer = _make(client, "Correcties")

        response = client.put(
            f"/api/layers/{layer['id']}", json={"name": "Maten", "colour": "#2f6fd1"}
        )

        assert response.status_code == 409

    # -- DELETE /api/layers/<id> -------------------------------------------

    def test_delete_layer_deletes_its_notes(self, client: FlaskClient):
        doomed = _make(client, "Maten")
        kept = _make(client, "Correcties")
        _place(
            client,
            doomed["id"],
            measurement={
                "far_end": {"element": "test-muur", "side": "left", "x": 351, "y": 140}
            },
        )
        _place(client, doomed["id"])
        kept_note = _place(client, kept["id"])

        response = client.delete(f"/api/layers/{doomed['id']}")

        assert response.status_code == 204
        assert response.data == b""
        layers = client.get("/api/layers").get_json()["layers"]
        assert [layer["id"] for layer in layers] == [kept["id"]]
        notes = client.get("/api/notes").get_json()["notes"]
        assert [note["id"] for note in notes] == [kept_note["id"]]

    @pytest.mark.usefixtures("photo_files")
    def test_delete_layer_deletes_its_photos_and_their_files(
        self, client: FlaskClient, session: Session, container: ServiceContainer
    ):
        doomed = _make(client, "Lekkage badkamer")
        added = _add_photo(client, _place(client, doomed["id"])["id"])
        keys = file_keys(session.get(Photo, added["id"]).storage_key)

        response = client.delete(f"/api/layers/{doomed['id']}")

        assert response.status_code == 204
        assert client.get(added["view_url"]).status_code == 404
        s3_service = container.s3_service()
        assert [s3_service.file_exists(key) for key in keys] == [False] * 3

    def test_delete_layer_that_does_not_exist(self, client: FlaskClient):
        response = client.delete("/api/layers/999999")

        assert response.status_code == 404

    # -- The owner's login -------------------------------------------------

    @pytest.mark.parametrize(("method", "path"), _ENDPOINTS)
    def test_without_login(self, oidc_client: Any, method: str, path: str):
        response = getattr(oidc_client, method)(
            path, json={"name": "Maten", "colour": "#3a9a4a"}
        )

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

        response = getattr(oidc_client, method)(
            path, json={"name": "Maten", "colour": "#3a9a4a"}
        )

        assert response.status_code == 403

    def test_with_the_owners_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        sign_in(oidc_client, test_settings, generate_test_jwt(roles=["admin"]))

        response = oidc_client.get("/api/layers")

        assert response.status_code == 200
