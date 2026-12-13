"""Pytest configuration and fixtures.

Infrastructure fixtures (app, client, session, OIDC, SSE) are defined in
conftest_infrastructure.py. This file re-exports them and adds app-specific
domain fixtures.

A fixture defined here after the import replaces the template's fixture of
the same name. To change the settings the test apps are built from, replace
``test_settings`` or ``test_app_settings``. With a database they are
session-scoped, because the app is, and a replacement keeps that scope.

A process the suite starts builds its app from the environment and ``.env``
alone, not from these fixtures (``tests/test_openapi_cache.py`` builds one
for the OpenAPI document). A setting the app cannot start without, which
only a fixture here gives, gets a default for those processes at the top of
this file, after the imports: ``os.environ.setdefault("MY_SETTING", "value")``.
Without one the suite passes where ``.env`` sets it, and fails in CI.
"""

from collections.abc import Generator
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.photo import Photo, file_keys
from app.services.container import ServiceContainer
from app.utils.after_commit import clear_after_commit_callbacks

# Import all infrastructure fixtures
from tests.conftest_infrastructure import *  # noqa: F403


def sign_in(client: Any, settings: Settings, token: str) -> None:
    """Hold the token as the browser does: in the access token cookie."""
    client.set_cookie(settings.oidc_cookie_name, token)


@pytest.fixture(autouse=True)
def _forget_after_commit_callbacks() -> Generator[None]:
    """Forget what a test left to run after a commit no request made.

    A request runs its after-commit callbacks at its teardown; a service
    test, with no request, runs them itself or leaves them, and the next
    test's request must not run them.
    """
    yield
    clear_after_commit_callbacks()


@pytest.fixture
def photo_files(session: Session, container: ServiceContainer) -> Generator[None]:
    """Delete the files of the photos a test leaves in the bucket.

    The test's rows are rolled back after it; the bucket is not.
    """
    yield
    s3_service = container.s3_service()
    for storage_key in session.scalars(select(Photo.storage_key)):
        for key in file_keys(storage_key):
            s3_service.delete_file(key)
