"""/api/share-links: the owner's share links."""

from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from flask.testing import FlaskClient

from app.config import Settings
from app.services.share_link_service import day_of
from tests.conftest import sign_in

_ENDPOINTS = [
    ("get", "/api/share-links"),
    ("post", "/api/share-links"),
    ("put", "/api/share-links/1"),
    ("delete", "/api/share-links/1"),
]


def _today() -> date:
    return day_of(datetime.now(UTC))


def _layer(client: FlaskClient, name: str) -> int:
    response = client.post("/api/layers", json={"name": name, "colour": "#d64545"})
    assert response.status_code == 201
    return response.get_json()["id"]


def _body(name: str, expiry_date: date, layer_ids: list[int]) -> dict[str, Any]:
    return {
        "name": name,
        "expiry_date": expiry_date.isoformat(),
        "layer_ids": layer_ids,
    }


def _make(
    client: FlaskClient, layer_ids: list[int], name: str = "Loodgieter"
) -> dict[str, Any]:
    response = client.post("/api/share-links", json=_body(name, _today(), layer_ids))
    assert response.status_code == 201
    return response.get_json()


def _expire(client: FlaskClient, share_link_id: int) -> None:
    yesterday = (_today() - timedelta(days=1)).isoformat()
    response = client.put(
        f"/api/testing/share-links/{share_link_id}/expiry-date",
        json={"expiry_date": yesterday},
    )
    assert response.status_code == 204


def _layers_through(client: FlaskClient, token: str) -> list[int] | int:
    """The layers a token opens, or the status it answers when it opens none."""
    response = client.get(f"/api/share/{token}")
    if response.status_code != 200:
        return response.status_code
    return [layer["id"] for layer in response.get_json()["layers"]]


class TestShareLinksApi:
    # -- GET /api/share-links ----------------------------------------------

    def test_list_share_links_without_share_links(self, client: FlaskClient):
        response = client.get("/api/share-links")

        assert response.status_code == 200
        assert response.get_json() == {"share_links": []}

    def test_list_share_links_without_their_tokens(self, client: FlaskClient):
        lekkage = _layer(client, "Lekkage badkamer")
        correcties = _layer(client, "Correcties")
        loodgieter = _make(client, [lekkage], "Loodgieter")
        schilder = _make(client, [correcties, lekkage], "Schilder")
        _expire(client, schilder["share_link"]["id"])

        response = client.get("/api/share-links")

        assert response.status_code == 200
        assert response.get_json() == {
            "share_links": [
                {
                    "id": loodgieter["share_link"]["id"],
                    "name": "Loodgieter",
                    "expiry_date": _today().isoformat(),
                    "expired": False,
                    "layer_ids": [lekkage],
                },
                {
                    "id": schilder["share_link"]["id"],
                    "name": "Schilder",
                    "expiry_date": (_today() - timedelta(days=1)).isoformat(),
                    "expired": True,
                    "layer_ids": [lekkage, correcties],
                },
            ]
        }
        text = response.get_data(as_text=True)
        assert loodgieter["token"] not in text
        assert schilder["token"] not in text

    # -- POST /api/share-links ---------------------------------------------

    def test_create_share_link(self, client: FlaskClient):
        lekkage = _layer(client, "Lekkage badkamer")
        correcties = _layer(client, "Correcties")
        later = _today() + timedelta(days=14)

        response = client.post(
            "/api/share-links",
            json=_body("  Loodgieter, lekkage badkamer ", later, [correcties, lekkage]),
        )

        assert response.status_code == 201
        body = response.get_json()
        assert body == {
            "share_link": {
                "id": body["share_link"]["id"],
                "name": "Loodgieter, lekkage badkamer",
                "expiry_date": later.isoformat(),
                "expired": False,
                "layer_ids": [lekkage, correcties],
            },
            "token": body["token"],
        }
        assert _layers_through(client, body["token"]) == [lekkage, correcties]

    def test_create_share_link_expiring_today(self, client: FlaskClient):
        layer = _layer(client, "Lekkage badkamer")

        response = client.post(
            "/api/share-links", json=_body("Loodgieter", _today(), [layer])
        )

        assert response.status_code == 201
        assert response.get_json()["share_link"]["expired"] is False
        assert _layers_through(client, response.get_json()["token"]) == [layer]

    @pytest.mark.parametrize(
        "body",
        [
            {"expiry_date": "2099-12-31", "layer_ids": [1]},
            {"name": "", "expiry_date": "2099-12-31", "layer_ids": [1]},
            {"name": "   ", "expiry_date": "2099-12-31", "layer_ids": [1]},
            {"name": "x" * 101, "expiry_date": "2099-12-31", "layer_ids": [1]},
            {"name": "Loodgieter", "layer_ids": [1]},
            {"name": "Loodgieter", "expiry_date": "31-12-2099", "layer_ids": [1]},
            {"name": "Loodgieter", "expiry_date": "2099-12-31"},
            {"name": "Loodgieter", "expiry_date": "2099-12-31", "layer_ids": []},
            {"name": "Loodgieter", "expiry_date": "2099-12-31", "layer_ids": ["Maten"]},
        ],
    )
    def test_create_share_link_refuses_an_invalid_body(
        self, client: FlaskClient, body: dict[str, Any]
    ):
        response = client.post("/api/share-links", json=body)

        assert response.status_code == 400
        assert client.get("/api/share-links").get_json() == {"share_links": []}

    def test_create_share_link_expiring_before_today(self, client: FlaskClient):
        layer = _layer(client, "Lekkage badkamer")
        yesterday = _today() - timedelta(days=1)

        response = client.post(
            "/api/share-links", json=_body("Loodgieter", yesterday, [layer])
        )

        assert response.status_code == 409
        assert response.get_json()["error"] == (
            f"Cannot make a share link because its expiry date {yesterday} "
            f"is before today, {_today()}"
        )
        assert client.get("/api/share-links").get_json() == {"share_links": []}

    def test_create_share_link_with_a_layer_that_does_not_exist(
        self, client: FlaskClient
    ):
        response = client.post(
            "/api/share-links", json=_body("Loodgieter", _today(), [999999])
        )

        assert response.status_code == 404
        assert response.get_json()["error"] == "Layer 999999 was not found"

    # -- PUT /api/share-links/<id> -----------------------------------------

    def test_update_share_link(self, client: FlaskClient):
        lekkage = _layer(client, "Lekkage badkamer")
        correcties = _layer(client, "Correcties")
        made = _make(client, [lekkage])
        link_id = made["share_link"]["id"]
        later = _today() + timedelta(days=30)

        response = client.put(
            f"/api/share-links/{link_id}",
            json=_body("Aannemer dak", later, [correcties]),
        )

        assert response.status_code == 200
        assert response.get_json() == {
            "id": link_id,
            "name": "Aannemer dak",
            "expiry_date": later.isoformat(),
            "expired": False,
            "layer_ids": [correcties],
        }
        assert made["token"] not in response.get_data(as_text=True)
        assert _layers_through(client, made["token"]) == [correcties]

    def test_update_share_link_opens_an_expired_link_again(self, client: FlaskClient):
        layer = _layer(client, "Lekkage badkamer")
        made = _make(client, [layer])
        link_id = made["share_link"]["id"]
        _expire(client, link_id)
        assert _layers_through(client, made["token"]) == 404

        response = client.put(
            f"/api/share-links/{link_id}", json=_body("Loodgieter", _today(), [layer])
        )

        assert response.status_code == 200
        assert response.get_json()["expired"] is False
        assert _layers_through(client, made["token"]) == [layer]

    @pytest.mark.parametrize(
        "body",
        [
            {"name": "", "expiry_date": "2099-12-31", "layer_ids": [1]},
            {"name": "Loodgieter", "expiry_date": "morgen", "layer_ids": [1]},
            {"name": "Loodgieter", "expiry_date": "2099-12-31", "layer_ids": []},
        ],
    )
    def test_update_share_link_refuses_an_invalid_body(
        self, client: FlaskClient, body: dict[str, Any]
    ):
        made = _make(client, [_layer(client, "Lekkage badkamer")])

        response = client.put(f"/api/share-links/{made['share_link']['id']}", json=body)

        assert response.status_code == 400
        assert client.get("/api/share-links").get_json()["share_links"] == [
            made["share_link"]
        ]

    def test_update_share_link_expiring_before_today(self, client: FlaskClient):
        layer = _layer(client, "Lekkage badkamer")
        made = _make(client, [layer])
        link_id = made["share_link"]["id"]

        response = client.put(
            f"/api/share-links/{link_id}",
            json=_body("Loodgieter", _today() - timedelta(days=1), [layer]),
        )

        assert response.status_code == 409
        assert client.get("/api/share-links").get_json()["share_links"] == [
            made["share_link"]
        ]

    def test_update_share_link_with_a_layer_that_does_not_exist(
        self, client: FlaskClient
    ):
        made = _make(client, [_layer(client, "Lekkage badkamer")])

        response = client.put(
            f"/api/share-links/{made['share_link']['id']}",
            json=_body("Loodgieter", _today(), [999999]),
        )

        assert response.status_code == 404
        assert response.get_json()["error"] == "Layer 999999 was not found"

    def test_update_share_link_that_does_not_exist(self, client: FlaskClient):
        layer = _layer(client, "Lekkage badkamer")

        response = client.put(
            "/api/share-links/999999", json=_body("Loodgieter", _today(), [layer])
        )

        assert response.status_code == 404
        assert response.get_json()["error"] == "Share link 999999 was not found"

    # -- DELETE /api/share-links/<id> --------------------------------------

    def test_delete_share_link(self, client: FlaskClient):
        layer = _layer(client, "Lekkage badkamer")
        doomed = _make(client, [layer], "Loodgieter")
        kept = _make(client, [layer], "Schilder")

        response = client.delete(f"/api/share-links/{doomed['share_link']['id']}")

        assert response.status_code == 204
        assert response.data == b""
        assert client.get("/api/share-links").get_json()["share_links"] == [
            kept["share_link"]
        ]
        assert _layers_through(client, doomed["token"]) == 404
        assert _layers_through(client, kept["token"]) == [layer]

    def test_delete_share_link_that_does_not_exist(self, client: FlaskClient):
        response = client.delete("/api/share-links/999999")

        assert response.status_code == 404

    # -- A deleted layer ---------------------------------------------------

    def test_a_deleted_layer_drops_out_of_its_links(self, client: FlaskClient):
        kept = _layer(client, "Lekkage badkamer")
        doomed = _layer(client, "Correcties")
        made = _make(client, [kept, doomed])

        client.delete(f"/api/layers/{doomed}")

        [link] = client.get("/api/share-links").get_json()["share_links"]
        assert link["layer_ids"] == [kept]
        assert _layers_through(client, made["token"]) == [kept]

    # -- The owner's login -------------------------------------------------

    @pytest.mark.parametrize(("method", "path"), _ENDPOINTS)
    def test_without_login(self, oidc_client: Any, method: str, path: str):
        response = getattr(oidc_client, method)(
            path, json=_body("Loodgieter", _today(), [1])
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
            path, json=_body("Loodgieter", _today(), [1])
        )

        assert response.status_code == 403

    def test_with_the_owners_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        sign_in(oidc_client, test_settings, generate_test_jwt(roles=["admin"]))
        made = _make(oidc_client, [_layer(oidc_client, "Lekkage badkamer")])
        link_id = made["share_link"]["id"]

        assert oidc_client.get("/api/share-links").status_code == 200
        assert oidc_client.delete(f"/api/share-links/{link_id}").status_code == 204
