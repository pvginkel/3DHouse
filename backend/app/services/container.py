"""Dependency injection container for services."""

from collections.abc import Callable
from typing import Any

from dependency_injector import containers, providers
from sqlalchemy.orm import sessionmaker

from app.app_config import AppSettings
from app.config import Settings
from app.services.auth_service import AuthService
from app.services.cas_image_service import CasImageService
from app.services.health_service import HealthService
from app.services.layer_service import LayerService
from app.services.metrics_service import MetricsService
from app.services.note_service import NoteService
from app.services.oidc_client_service import OidcClientService
from app.services.photo_service import PhotoService
from app.services.s3_service import S3Service
from app.services.share_link_service import ShareLinkService
from app.services.sse_connection_manager import SSEConnectionManager
from app.services.task_service import TaskService
from app.services.testing_service import TestingService
from app.utils.lifecycle_coordinator import LifecycleCoordinator
from app.utils.temp_file_manager import TempFileManager

# Background service startup registry. Services register lambdas here
# (co-located with their provider definitions) that are invoked by
# start_background_services() during app startup.
_background_starters: list[Callable[[Any], None]] = []


def register_for_background_startup(fn: Callable[[Any], None]) -> None:
    """Register a callable to be invoked during background service startup."""
    _background_starters.append(fn)


class ServiceContainer(containers.DeclarativeContainer):
    """Container for service dependency injection."""

    # Configuration providers
    config = providers.Dependency(instance_of=Settings)
    app_config = providers.Dependency(instance_of=AppSettings)
    session_maker = providers.Dependency(instance_of=sessionmaker)
    db_session = providers.ContextLocalSingleton(session_maker.provided.call())

    # Lifecycle coordinator - manages startup and graceful shutdown
    lifecycle_coordinator = providers.Singleton(
        LifecycleCoordinator,
        graceful_shutdown_timeout=config.provided.graceful_shutdown_timeout,
    )

    # Health service - services register their own readiness checks with it
    health_service = providers.Singleton(
        HealthService,
        lifecycle_coordinator=lifecycle_coordinator,
        settings=config,
    )

    # S3 storage services
    s3_service = providers.Factory(
        S3Service, settings=config, health_service=health_service
    )
    register_for_background_startup(lambda c: c.s3_service().startup())

    cas_image_service = providers.Factory(
        CasImageService,
        s3_service=s3_service,
        app_settings=app_config,
    )

    # Testing service - test sessions, content generation, the SSE test hooks
    testing_service = providers.Factory(TestingService)

    # Temp file manager
    temp_file_manager = providers.Singleton(
        TempFileManager,
        lifecycle_coordinator=lifecycle_coordinator,
    )
    register_for_background_startup(
        lambda c: c.temp_file_manager().start_cleanup_thread()
    )

    # Metrics service - background thread for Prometheus metrics
    metrics_service = providers.Singleton(
        MetricsService,
        container=providers.Self(),
        lifecycle_coordinator=lifecycle_coordinator,
    )

    # Auth services - OIDC authentication. Every read and write is the owner's:
    # the client role "admin", the one configured role, so a signed-in user
    # without it gets 403 on every endpoint (the blanket check in
    # check_authorization), and the local admin of an OIDC-disabled dev stack
    # holds it.
    auth_service = providers.Singleton(AuthService, config=config, admin_role="admin")
    oidc_client_service = providers.Singleton(OidcClientService, config=config)

    # SSE connection manager (always included - TaskService depends on it)
    sse_connection_manager = providers.Singleton(
        SSEConnectionManager,
        lifecycle_coordinator=lifecycle_coordinator,
    )

    # Task service - in-memory task management
    task_service = providers.Singleton(
        TaskService,
        lifecycle_coordinator=lifecycle_coordinator,
        sse_connection_manager=sse_connection_manager,
        max_workers=config.provided.task_max_workers,
        task_timeout=config.provided.task_timeout_seconds,
        cleanup_interval=config.provided.task_cleanup_interval_seconds,
    )
    register_for_background_startup(lambda c: c.task_service().startup())

    # The owner's layers, the notes pinned to the house in them, and their photos
    photo_service = providers.Factory(
        PhotoService, db_session=db_session, s3_service=s3_service
    )
    layer_service = providers.Factory(
        LayerService, db_session=db_session, photo_service=photo_service
    )
    note_service = providers.Factory(
        NoteService, db_session=db_session, photo_service=photo_service
    )

    # The owner's share links, and what each one's token opens
    share_link_service = providers.Factory(
        ShareLinkService, db_session=db_session, photo_service=photo_service
    )


def start_background_services(container: Any) -> None:
    """Eagerly instantiate and start all registered background services."""
    for starter in _background_starters:
        starter(container)
