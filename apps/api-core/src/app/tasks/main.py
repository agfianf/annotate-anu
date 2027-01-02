"""Celery application configuration."""

from celery import Celery
from celery.signals import worker_process_init

from app.config import settings
from app.helpers.garbage import keep_collector_off_startup_objects

celery_app = Celery(
    "annotateanu",
    broker=settings.CELERY_BROKER_URL,
    backend=settings.CELERY_RESULT_BACKEND,
    include=[
        "app.tasks.export",
        "app.tasks.quality",
        "app.tasks.classification",
        "app.tasks.auto_label",
        "app.tasks.dataset_version",
        "app.tasks.cvat_import",
        "app.tasks.object_crop",
        "app.tasks.object_measures",
        "app.tasks.image_channels",
        "app.tasks.project_look",
    ],
)

# Celery configuration
celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    task_time_limit=3600,  # 1 hour max
    task_soft_time_limit=3300,  # 55 minutes soft limit
    worker_prefetch_multiplier=1,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    # In kB. A process that needed more, such as for the check of large photos, is replaced after its task, so that no memory stays behind
    worker_max_memory_per_child=500_000,
)


@worker_process_init.connect
def _worker_process_started(**_) -> None:
    keep_collector_off_startup_objects()
