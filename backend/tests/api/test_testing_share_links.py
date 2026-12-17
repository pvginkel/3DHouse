"""/api/testing/share-links: share link state the owner's API cannot make."""

from datetime import UTC, datetime
from typing import Any

import pytest
from flask.testing import FlaskClient

from app.services.share_link_service import day_of


def _make(client: FlaskClient) -> dict[str, Any]:
    response = client.post("/api/layers", json={"name": "Maten", "colour": "#3a9a4a"})
    assert response.status_code == 201
    body = {
        "name": "Schilder",
        "expiry_date": day_of(datetime.now(UTC)).isoformat(),
        "layer_ids": [response.get_json()["id"]],
    }
    response = client.post("/api/share-links", json=body)
    assert response.status_code == 201
    return response.get_json()


class TestTestingShareLinksApi:
    def test_set_expiry_date_to_a_date_before_today(self, client: FlaskClient):
        made = _make(client)
        link_id = made["share_link"]["id"]

        response = client.put(
            f"/api/testing/share-links/{link_id}/expiry-date",
            json={"expiry_date": "2026-01-01"},
        )

        assert response.status_code == 204
        assert response.data == b""
        [link] = client.get("/api/share-links").get_json()["share_links"]
        assert (link["expiry_date"], link["expired"]) == ("2026-01-01", True)
        assert client.get(f"/api/share/{made['token']}").status_code == 404

    @pytest.mark.parametrize("body", [{}, {"expiry_date": "gisteren"}])
    def test_set_expiry_date_refuses_an_invalid_body(
        self, client: FlaskClient, body: dict[str, Any]
    ):
        made = _make(client)

        response = client.put(
            f"/api/testing/share-links/{made['share_link']['id']}/expiry-date",
            json=body,
        )

        assert response.status_code == 400

    def test_set_expiry_date_of_a_link_that_does_not_exist(self, client: FlaskClient):
        response = client.put(
            "/api/testing/share-links/999999/expiry-date",
            json={"expiry_date": "2026-01-01"},
        )

        assert response.status_code == 404
        assert response.get_json()["error"] == "Share link 999999 was not found"
