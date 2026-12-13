"""/api/notes: the owner's notes, pinned to faces of the house."""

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
    ("get", "/api/notes"),
    ("post", "/api/notes"),
    ("put", "/api/notes/1"),
    ("delete", "/api/notes/1"),
]

_VIEW = {
    "eye": {"x": 410.5, "y": 220, "z": 160},
    "target": {"x": 455, "y": 240, "z": 210},
    "standing": True,
}


def _anchor(
    element: str = "test-muur", side: str = "left", x: float = 60, y: float = 140
) -> dict[str, Any]:
    return {"element": element, "side": side, "x": x, "y": y}


@pytest.fixture
def layer_id(client: FlaskClient) -> int:
    response = client.post(
        "/api/layers", json={"name": "Lekkage badkamer", "colour": "#d64545"}
    )
    return response.get_json()["id"]


@pytest.fixture
def other_layer_id(client: FlaskClient) -> int:
    response = client.post("/api/layers", json={"name": "Maten", "colour": "#3a9a4a"})
    return response.get_json()["id"]


def _place(client: FlaskClient, layer_id: int, **fields: Any) -> dict[str, Any]:
    body = {"layer_id": layer_id, "title": "Vochtplek", "anchor": _anchor(), **fields}
    response = client.post("/api/notes", json=body)
    assert response.status_code == 201
    return response.get_json()


def _as_update(note: dict[str, Any], **fields: Any) -> dict[str, Any]:
    """The note's PUT body: the note as listed, less its id, with ``fields`` changed."""
    return {key: value for key, value in note.items() if key != "id"} | fields


class TestNotesApi:
    # -- GET /api/notes ----------------------------------------------------

    def test_list_notes_without_notes(self, client: FlaskClient):
        response = client.get("/api/notes")

        assert response.status_code == 200
        assert response.get_json() == {"notes": []}

    def test_list_notes(
        self, client: FlaskClient, layer_id: int, other_layer_id: int
    ):
        note = _place(client, layer_id, title="Vochtplek boven het raam", view=_VIEW)
        measurement = _place(
            client,
            other_layer_id,
            title="Gevel",
            anchor=_anchor("test-gevel", "left", 0, 120),
            measurement={"far_end": _anchor("test-gevel", "left", 291, 120)},
        )

        response = client.get("/api/notes")

        assert response.status_code == 200
        assert response.get_json() == {
            "notes": [
                {
                    "id": note["id"],
                    "layer_id": layer_id,
                    "title": "Vochtplek boven het raam",
                    "text": "",
                    "anchor": {"element": "test-muur", "side": "left", "x": 60.0, "y": 140.0},
                    "view": {
                        "eye": {"x": 410.5, "y": 220.0, "z": 160.0},
                        "target": {"x": 455.0, "y": 240.0, "z": 210.0},
                        "standing": True,
                    },
                    "measurement": None,
                    "photos": [],
                },
                {
                    "id": measurement["id"],
                    "layer_id": other_layer_id,
                    "title": "Gevel",
                    "text": "",
                    "anchor": {"element": "test-gevel", "side": "left", "x": 0.0, "y": 120.0},
                    "view": None,
                    "measurement": {
                        "far_end": {
                            "element": "test-gevel",
                            "side": "left",
                            "x": 291.0,
                            "y": 120.0,
                        }
                    },
                    "photos": [],
                },
            ]
        }

    # -- POST /api/notes ---------------------------------------------------

    def test_create_note(self, client: FlaskClient, layer_id: int):
        response = client.post(
            "/api/notes",
            json={
                "layer_id": layer_id,
                "title": " Plafond onder de badkamer ",
                "text": "Bruine kring",
                "anchor": _anchor("test-vloer", "underside", 512.25, -318),
            },
        )

        assert response.status_code == 201
        body = response.get_json()
        assert isinstance(body["id"], int)
        assert body == {
            "id": body["id"],
            "layer_id": layer_id,
            "title": "Plafond onder de badkamer",
            "text": "Bruine kring",
            "anchor": {
                "element": "test-vloer",
                "side": "underside",
                "x": 512.25,
                "y": -318.0,
            },
            "view": None,
            "measurement": None,
            "photos": [],
        }

    @pytest.mark.parametrize("side", ["left", "right", "top", "underside"])
    def test_create_note_on_every_side(
        self, client: FlaskClient, layer_id: int, side: str
    ):
        note = _place(client, layer_id, anchor=_anchor(side=side))

        assert note["anchor"]["side"] == side

    def test_create_note_with_a_view_and_a_measurement(
        self, client: FlaskClient, layer_id: int
    ):
        note = _place(
            client,
            layer_id,
            view=_VIEW,
            measurement={"far_end": _anchor(x=351)},
        )

        assert note["view"] == {
            "eye": {"x": 410.5, "y": 220.0, "z": 160.0},
            "target": {"x": 455.0, "y": 240.0, "z": 210.0},
            "standing": True,
        }
        assert note["measurement"] == {"far_end": _anchor(x=351.0)}

    @pytest.mark.parametrize(
        "change",
        [
            {"layer_id": None},
            {"title": ""},
            {"title": "   "},
            {"title": "x" * 201},
            {"anchor": None},
            {"anchor": _anchor(element="")},
            {"anchor": _anchor(element="x" * 101)},
            {"anchor": _anchor(side="front")},
            {"anchor": _anchor(side="center")},
            {"anchor": {"element": "test-muur", "side": "left", "x": 60}},
            {"anchor": _anchor(x="links")},  # type: ignore[arg-type]
            {"view": {"eye": {"x": 1, "y": 2, "z": 3}, "standing": True}},
            {"view": {**_VIEW, "standing": None}},
            {"measurement": {}},
            {"measurement": {"far_end": _anchor(side="front")}},
        ],
    )
    def test_create_note_refuses_an_invalid_body(
        self, client: FlaskClient, layer_id: int, change: dict[str, Any]
    ):
        body = {
            "layer_id": layer_id,
            "title": "Vochtplek",
            "anchor": _anchor(),
        } | change

        response = client.post("/api/notes", json=body)

        assert response.status_code == 400
        assert client.get("/api/notes").get_json() == {"notes": []}

    @pytest.mark.parametrize("number", ["NaN", "Infinity", "-Infinity"])
    def test_create_note_refuses_a_spot_that_is_no_number(
        self, client: FlaskClient, layer_id: int, number: str
    ):
        body = (
            f'{{"layer_id": {layer_id}, "title": "Vochtplek", "anchor": '
            f'{{"element": "test-muur", "side": "left", "x": {number}, "y": 140}}}}'
        )

        response = client.post(
            "/api/notes", data=body, content_type="application/json"
        )

        assert response.status_code == 400

    def test_create_note_in_a_layer_that_does_not_exist(self, client: FlaskClient):
        response = client.post(
            "/api/notes",
            json={"layer_id": 999999, "title": "Vochtplek", "anchor": _anchor()},
        )

        assert response.status_code == 404
        assert response.get_json()["error"] == "Layer 999999 was not found"

    # -- PUT /api/notes/<id> -----------------------------------------------

    def test_update_note(
        self, client: FlaskClient, layer_id: int, other_layer_id: int
    ):
        note = _place(client, layer_id)

        response = client.put(
            f"/api/notes/{note['id']}",
            json=_as_update(
                note,
                layer_id=other_layer_id,
                title="Dit raam heeft 3 vakken",
                text="Niet 6",
                anchor=_anchor("test-raam", "right", 40, 90),
                view=_VIEW,
            ),
        )

        assert response.status_code == 200
        assert response.get_json() == {
            "id": note["id"],
            "layer_id": other_layer_id,
            "title": "Dit raam heeft 3 vakken",
            "text": "Niet 6",
            "anchor": {"element": "test-raam", "side": "right", "x": 40.0, "y": 90.0},
            "view": {
                "eye": {"x": 410.5, "y": 220.0, "z": 160.0},
                "target": {"x": 455.0, "y": 240.0, "z": 210.0},
                "standing": True,
            },
            "measurement": None,
            "photos": [],
        }
        assert client.get("/api/notes").get_json()["notes"] == [response.get_json()]

    def test_update_note_clears_its_view(self, client: FlaskClient, layer_id: int):
        note = _place(client, layer_id, view=_VIEW)

        response = client.put(f"/api/notes/{note['id']}", json=_as_update(note, view=None))

        assert response.status_code == 200
        assert response.get_json()["view"] is None

    def test_update_saved_measurement_replaces_both_ends(
        self, client: FlaskClient, layer_id: int
    ):
        note = _place(
            client,
            layer_id,
            title="Gevel",
            text="Van hoek tot hoek",
            view=_VIEW,
            measurement={"far_end": _anchor("test-gevel", "left", 291, 120)},
        )

        response = client.put(
            f"/api/notes/{note['id']}",
            json=_as_update(
                note,
                anchor=_anchor("test-gevel-nieuw", "right", 5, 100),
                measurement={"far_end": _anchor("test-gevel-nieuw", "right", 301, 100)},
            ),
        )

        assert response.status_code == 200
        assert response.get_json() == note | {
            "anchor": _anchor("test-gevel-nieuw", "right", 5.0, 100.0),
            "measurement": {"far_end": _anchor("test-gevel-nieuw", "right", 301.0, 100.0)},
        }

    @pytest.mark.parametrize(
        "drop", ["layer_id", "title", "text", "anchor", "view", "measurement"]
    )
    def test_update_note_needs_every_field(
        self, client: FlaskClient, layer_id: int, drop: str
    ):
        note = _place(client, layer_id, text="Lekt")
        body = {key: value for key, value in _as_update(note).items() if key != drop}

        response = client.put(f"/api/notes/{note['id']}", json=body)

        assert response.status_code == 400
        assert client.get("/api/notes").get_json()["notes"] == [note]

    def test_update_note_that_does_not_exist(self, client: FlaskClient, layer_id: int):
        note = _place(client, layer_id)

        response = client.put("/api/notes/999999", json=_as_update(note))

        assert response.status_code == 404
        assert response.get_json()["error"] == "Note 999999 was not found"

    def test_update_note_into_a_layer_that_does_not_exist(
        self, client: FlaskClient, layer_id: int
    ):
        note = _place(client, layer_id)

        response = client.put(
            f"/api/notes/{note['id']}", json=_as_update(note, layer_id=999999)
        )

        assert response.status_code == 404
        assert response.get_json()["error"] == "Layer 999999 was not found"

    def test_update_note_refuses_a_far_end_for_a_note(
        self, client: FlaskClient, layer_id: int
    ):
        note = _place(client, layer_id)

        response = client.put(
            f"/api/notes/{note['id']}",
            json=_as_update(note, measurement={"far_end": _anchor(x=351)}),
        )

        assert response.status_code == 409
        assert response.get_json()["error"] == (
            f"Cannot give note {note['id']} a far end because it is no saved measurement"
        )

    def test_update_saved_measurement_refuses_to_drop_its_far_end(
        self, client: FlaskClient, layer_id: int
    ):
        note = _place(client, layer_id, measurement={"far_end": _anchor(x=351)})

        response = client.put(
            f"/api/notes/{note['id']}", json=_as_update(note, measurement=None)
        )

        assert response.status_code == 409
        assert client.get("/api/notes").get_json()["notes"] == [note]

    # -- DELETE /api/notes/<id> --------------------------------------------

    def test_delete_note(self, client: FlaskClient, layer_id: int):
        doomed = _place(client, layer_id, measurement={"far_end": _anchor(x=351)})
        kept = _place(client, layer_id)

        response = client.delete(f"/api/notes/{doomed['id']}")

        assert response.status_code == 204
        assert response.data == b""
        assert client.get("/api/notes").get_json()["notes"] == [kept]
        layers = client.get("/api/layers").get_json()["layers"]
        assert [layer["note_count"] for layer in layers] == [1]

    @pytest.mark.usefixtures("photo_files")
    def test_delete_note_deletes_its_photos_and_their_files(
        self,
        client: FlaskClient,
        session: Session,
        container: ServiceContainer,
        layer_id: int,
    ):
        doomed = _place(client, layer_id)
        response = client.post(
            f"/api/notes/{doomed['id']}/photos",
            data={"file": (BytesIO(photo()), "IMG_0001.JPG")},
            content_type="multipart/form-data",
        )
        added = response.get_json()
        keys = file_keys(session.get(Photo, added["id"]).storage_key)

        response = client.delete(f"/api/notes/{doomed['id']}")

        assert response.status_code == 204
        assert client.get(added["view_url"]).status_code == 404
        s3_service = container.s3_service()
        assert [s3_service.file_exists(key) for key in keys] == [False] * 3

    def test_delete_note_that_does_not_exist(self, client: FlaskClient):
        response = client.delete("/api/notes/999999")

        assert response.status_code == 404

    # -- The owner's login -------------------------------------------------

    @pytest.mark.parametrize(("method", "path"), _ENDPOINTS)
    def test_without_login(self, oidc_client: Any, method: str, path: str):
        response = getattr(oidc_client, method)(path, json={})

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

        response = getattr(oidc_client, method)(path, json={})

        assert response.status_code == 403

    def test_with_the_owners_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        sign_in(oidc_client, test_settings, generate_test_jwt(roles=["admin"]))

        response = oidc_client.get("/api/notes")

        assert response.status_code == 200
