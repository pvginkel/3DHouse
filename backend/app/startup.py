"""App-specific startup hooks.

Hook points called by create_app():
  - create_container()
  - register_blueprints()
  - register_error_handlers()
  - register_root_blueprints()

Hook points called by CLI command handlers:
  - register_cli_commands()
  - post_migration_hook()
  - load_test_data_hook()
"""

from __future__ import annotations

import click
from flask import Blueprint, Flask

from app.services.container import ServiceContainer


def create_container() -> ServiceContainer:
    """Create and configure the application's service container."""
    return ServiceContainer()


def register_blueprints(api_bp: Blueprint, app: Flask) -> None:
    """Register all app-specific blueprints on api_bp (under /api prefix)."""
    # api_bp is the process's one; a second app (the tests build several)
    # finds it registered already, with these on it.
    if api_bp._got_registered_once:
        return

    from app.api.layers import layers_bp
    from app.api.notes import notes_bp
    from app.api.photos import photos_bp
    from app.api.share import share_bp
    from app.api.share_links import share_links_bp

    api_bp.register_blueprint(layers_bp)
    api_bp.register_blueprint(notes_bp)
    api_bp.register_blueprint(photos_bp)
    api_bp.register_blueprint(share_links_bp)
    api_bp.register_blueprint(share_bp)


def register_error_handlers(app: Flask) -> None:
    """Register app-specific error handlers."""
    pass


def register_root_blueprints(app: Flask) -> None:
    """Register app-specific blueprints directly on the app (not under /api prefix).

    Use this for internal endpoints, WebSocket handlers, or other routes
    that should not be nested under the /api URL prefix.
    """
    from app.api.testing_share_links import testing_share_links_bp

    app.register_blueprint(testing_share_links_bp)


def register_cli_commands(cli: click.Group) -> None:
    """Register app-specific CLI commands."""
    pass


def post_migration_hook(app: Flask) -> None:
    """Run after database migrations (e.g., sync master data)."""
    pass


def load_test_data_hook(app: Flask) -> None:
    """Load test fixtures after database recreation."""
    pass
