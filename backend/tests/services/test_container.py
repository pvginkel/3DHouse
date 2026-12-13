"""The container's auth service: every read and write is the owner's."""

import time
from typing import Any

import jwt
from flask import Flask

from app.config import Settings


def _sign_in(client: Any, settings: Settings, token: str) -> None:
    """Hold the token as the browser does: in the access token cookie."""
    client.set_cookie(settings.oidc_cookie_name, token)


def _client_role_token(generate_test_jwt: Any, settings: Settings, role: str) -> str:
    """A token carrying the role as Keycloak puts a client role, in resource_access."""
    now = int(time.time())
    payload = {
        "sub": "client-role-user",
        "iss": settings.oidc_issuer_url,
        "aud": settings.oidc_client_id,
        "exp": now + 3600,
        "iat": now,
        "resource_access": {settings.oidc_audience: {"roles": [role]}},
    }
    return jwt.encode(
        payload,
        generate_test_jwt.private_key,
        algorithm="RS256",
        headers={"kid": "test-key-id"},
    )


class TestOwnerRole:
    def test_the_owners_role_is_the_one_configured_role(self, app: Flask):
        auth_service = app.container.auth_service()  # type: ignore[attr-defined]

        assert auth_service.configured_roles == {"admin"}

    def test_self_without_login(self, oidc_client: Any):
        assert oidc_client.get("/api/auth/self").status_code == 401

    def test_self_without_the_owners_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        _sign_in(oidc_client, test_settings, generate_test_jwt(roles=["editor"]))

        assert oidc_client.get("/api/auth/self").status_code == 403

    def test_self_with_the_owners_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        _sign_in(oidc_client, test_settings, generate_test_jwt(roles=["admin"]))

        response = oidc_client.get("/api/auth/self")

        assert response.status_code == 200
        assert response.get_json()["roles"] == ["admin"]

    def test_self_with_the_owners_client_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        token = _client_role_token(generate_test_jwt, test_settings, "admin")
        _sign_in(oidc_client, test_settings, token)

        assert oidc_client.get("/api/auth/self").status_code == 200

    def test_read_without_login(self, oidc_client: Any):
        assert oidc_client.get("/api/ui-setup").status_code == 401

    def test_read_without_the_owners_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        _sign_in(oidc_client, test_settings, generate_test_jwt(roles=["editor"]))

        assert oidc_client.get("/api/ui-setup").status_code == 403

    def test_read_with_the_owners_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        _sign_in(oidc_client, test_settings, generate_test_jwt(roles=["admin"]))

        assert oidc_client.get("/api/ui-setup").status_code == 200

    def test_write_without_the_owners_role(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        _sign_in(oidc_client, test_settings, generate_test_jwt(roles=["editor"]))

        response = oidc_client.post("/api/tasks/no-such-task/cancel")

        assert response.status_code == 403

    def test_write_with_the_owners_role_reaches_the_endpoint(
        self, oidc_client: Any, generate_test_jwt: Any, test_settings: Settings
    ):
        _sign_in(oidc_client, test_settings, generate_test_jwt(roles=["admin"]))

        response = oidc_client.post("/api/tasks/no-such-task/cancel")

        assert response.status_code == 404

    def test_the_local_admin_of_a_dev_stack_without_oidc(self, client: Any):
        assert client.get("/api/ui-setup").status_code == 200
