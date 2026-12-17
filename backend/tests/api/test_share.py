"""/api/share/<token>: what a share link opens, read-only, under its token."""

from datetime import UTC, date, datetime, timedelta
from io import BytesIO
from typing import Any

import pytest
from flask import Flask
from flask.testing import FlaskClient

from app.config import Settings
from app.models.photo import PhotoCopy
from app.services.share_link_service import day_of
from tests.conftest import sign_in
from tests.photo_files import looks_upright, metadata_of, photo

pytestmark = pytest.mark.usefixtures("photo_files")


def _today() -> date:
    return day_of(datetime.now(UTC))


def _layer(client: FlaskClient, name: str, colour: str = "#d64545") -> dict[str, Any]:
    response = client.post("/api/layers", json={"name": name, "colour": colour})
    assert response.status_code == 201
    return response.get_json()


def _place(
    client: FlaskClient, layer_id: int, title: str, **fields: Any
) -> dict[str, Any]:
    note = {
        "layer_id": layer_id,
        "title": title,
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


def _make(
    client: FlaskClient, layer_ids: list[int], expiry_date: date | None = None
) -> dict[str, Any]:
    body = {
        "name": "Loodgieter, lekkage badkamer",
        "expiry_date": (expiry_date or _today()).isoformat(),
        "layer_ids": layer_ids,
    }
    response = client.post("/api/share-links", json=body)
    assert response.status_code == 201
    return response.get_json()


def _set_expiry_date(
    client: FlaskClient, share_link_id: int, expiry_date: date
) -> None:
    response = client.put(
        f"/api/testing/share-links/{share_link_id}/expiry-date",
        json={"expiry_date": expiry_date.isoformat()},
    )
    assert response.status_code == 204


def _without_correlation_id(body: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in body.items() if key != "correlationId"}


class _House:
    """Two layers, one shared and one not, each with a note and a photo."""

    def __init__(self, client: FlaskClient) -> None:
        self.shared = _layer(client, "Lekkage badkamer", "#d64545")
        self.private = _layer(client, "Correcties", "#2f6fd1")
        self.note = _place(
            client,
            self.shared["id"],
            "Vochtplek",
            text="Onder het raam",
            view={
                "eye": {"x": 100, "y": 200, "z": 160},
                "target": {"x": 300, "y": 200, "z": 120},
                "standing": True,
            },
        )
        self.measurement = _place(
            client,
            self.shared["id"],
            "Breedte",
            measurement={
                "far_end": {"element": "test-muur", "side": "left", "x": 351, "y": 140}
            },
        )
        self.private_note = _place(client, self.private["id"], "Hoogte klopt niet")
        self.photo = _add_photo(client, self.note["id"])
        self.private_photo = _add_photo(client, self.private_note["id"])
        self.link = _make(client, [self.shared["id"]])
        self.token: str = self.link["token"]


@pytest.fixture
def house(client: FlaskClient) -> _House:
    return _House(client)


class TestShareApi:
    # -- GET /api/share/<token> --------------------------------------------

    def test_get_share(self, client: FlaskClient, house: _House):
        response = client.get(f"/api/share/{house.token}")

        assert response.status_code == 200
        base = f"/api/share/{house.token}/photos/{house.photo['id']}"
        assert response.get_json() == {
            "layers": [
                {
                    "id": house.shared["id"],
                    "name": "Lekkage badkamer",
                    "colour": "#d64545",
                    "sort_order": house.shared["sort_order"],
                }
            ],
            "notes": [
                {
                    **house.note,
                    "photos": [
                        {
                            **house.photo,
                            "view_url": f"{base}/view",
                            "thumbnail_url": f"{base}/thumbnail",
                        }
                    ],
                },
                house.measurement,
            ],
        }

    def test_get_share_gives_neither_the_links_name_nor_the_owners_photo_paths(
        self, client: FlaskClient, house: _House
    ):
        text = client.get(f"/api/share/{house.token}").get_data(as_text=True)

        assert "Loodgieter" not in text
        assert "/api/photos/" not in text

    def test_get_share_reaches_a_note_added_later(
        self, client: FlaskClient, house: _House
    ):
        later = _place(client, house.shared["id"], "Later")

        notes = client.get(f"/api/share/{house.token}").get_json()["notes"]

        assert [note["id"] for note in notes] == [
            house.note["id"],
            house.measurement["id"],
            later["id"],
        ]

    def test_get_share_on_its_expiry_date(self, client: FlaskClient, house: _House):
        _set_expiry_date(client, house.link["share_link"]["id"], _today())

        assert client.get(f"/api/share/{house.token}").status_code == 200

    # -- One 404 for what a token does not open ----------------------------

    def test_one_answer_for_what_a_token_does_not_open(
        self, client: FlaskClient, house: _House
    ):
        expired = _make(client, [house.shared["id"]])
        _set_expiry_date(
            client, expired["share_link"]["id"], _today() - timedelta(days=1)
        )
        deleted = _make(client, [house.shared["id"]])
        client.delete(f"/api/share-links/{deleted['share_link']['id']}")
        photos = f"/api/share/{house.token}/photos"
        paths = [
            "/api/share/unknown",
            f"/api/share/{house.token}x",
            f"/api/share/{expired['token']}",
            f"/api/share/{expired['token']}/photos/{house.photo['id']}/view",
            f"/api/share/{deleted['token']}",
            f"/api/share/{deleted['token']}/photos/{house.photo['id']}/thumbnail",
            f"{photos}/{house.private_photo['id']}/view",
            f"{photos}/{house.private_photo['id']}/thumbnail",
            f"{photos}/999999/view",
        ]

        responses = [client.get(path) for path in paths]

        assert [response.status_code for response in responses] == [404] * len(paths)
        answers = [
            _without_correlation_id(response.get_json()) for response in responses
        ]
        assert answers == [
            {
                "error": "Share link was not found",
                "details": {"message": "The requested resource could not be found"},
                "code": "RECORD_NOT_FOUND",
            }
        ] * len(paths)

    def test_the_owners_photo_path_is_not_under_the_token(
        self, client: FlaskClient, house: _House
    ):
        response = client.get(
            f"/api/share/{house.token}/photos/{house.private_photo['id']}"
        )

        assert response.status_code == 404

    # -- GET /api/share/<token>/photos/<id>/view, /thumbnail ---------------

    @pytest.mark.parametrize("copy", list(PhotoCopy))
    def test_get_copy(self, client: FlaskClient, house: _House, copy: PhotoCopy):
        url = f"/api/share/{house.token}/photos/{house.photo['id']}/{copy}"

        response = client.get(url)

        assert response.status_code == 200
        assert response.mimetype == "image/jpeg"
        assert response.headers["Cache-Control"] == "private, no-cache"
        assert (
            response.data == client.get(f"/api/photos/{house.photo['id']}/{copy}").data
        )
        assert looks_upright(response.data)
        assert metadata_of(response.data) == {}

    # -- Nothing written ---------------------------------------------------

    @pytest.mark.parametrize("method", ["post", "put", "patch", "delete"])
    def test_takes_no_write(self, client: FlaskClient, house: _House, method: str):
        before = client.get(f"/api/share/{house.token}").get_json()
        paths = [
            f"/api/share/{house.token}",
            f"/api/share/{house.token}/photos",
            f"/api/share/{house.token}/photos/{house.photo['id']}/view",
            f"/api/share/{house.token}/photos/{house.photo['id']}/thumbnail",
        ]

        statuses = [
            getattr(client, method)(path, json={"title": "Erbij"}).status_code
            for path in paths
        ]

        assert all(status in (404, 405) for status in statuses)
        assert client.get(f"/api/share/{house.token}").get_json() == before

    # -- The token is the only gate ----------------------------------------

    def test_every_caller_sees_the_same(
        self,
        oidc_app: Flask,
        generate_test_jwt: Any,
        test_settings: Settings,
    ):
        owner = oidc_app.test_client()
        sign_in(owner, test_settings, generate_test_jwt(roles=["admin"]))
        house = _House(owner)
        without_role = oidc_app.test_client()
        sign_in(without_role, test_settings, generate_test_jwt(roles=["editor"]))
        signed_out = oidc_app.test_client()
        share = f"/api/share/{house.token}"
        view = f"{share}/photos/{house.photo['id']}/view"

        answers = [
            (
                caller.get(share).status_code,
                caller.get(share).get_json(),
                caller.get(view).status_code,
                caller.get(view).data,
                caller.get("/api/share/unknown").status_code,
            )
            for caller in (signed_out, without_role, owner)
        ]

        assert answers[0][0] == 200
        assert answers[0][2] == 200
        assert answers[0][4] == 404
        assert answers == [answers[0]] * 3

    def test_a_visitor_signed_out_keeps_out_of_the_owners_photos(
        self,
        oidc_app: Flask,
        generate_test_jwt: Any,
        test_settings: Settings,
    ):
        owner = oidc_app.test_client()
        sign_in(owner, test_settings, generate_test_jwt(roles=["admin"]))
        house = _House(owner)
        signed_out = oidc_app.test_client()

        assert signed_out.get(house.photo["view_url"]).status_code == 401
        assert signed_out.get(f"/api/share/{house.token}").status_code == 200
