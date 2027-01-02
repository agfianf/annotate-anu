"""SQLAlchemy Core models for AnnotateANU."""

from app.models.access_token import personal_access_tokens
from app.models.activity import annotation_work, project_activity
from app.models.annotation import (
    detections,
    image_tags,
    keypoints,
    pose_skeletons,
    segmentations,
)
from app.models.attribute import attribute_schemas, image_attributes
from app.models.auto_label import auto_label_images, auto_label_runs
from app.models.byom import registered_models
from app.models.class_suggestion import class_suggestions
from app.models.cvat_import import cvat_import_projects, cvat_imports
from app.models.data_management import (
    project_images,
    shared_image_tags,
    shared_images,
    tag_categories,
    tags,
)
from app.models.dataset_version import dataset_version_images, dataset_versions
from app.models.export import exports, saved_filters
from app.models.history import annotation_events, version_snapshots
from app.models.image import images
from app.models.image_quality import image_quality_metrics, quality_jobs
from app.models.image_set import (
    image_set_additions,
    image_set_images,
    image_set_limits,
    image_set_opened,
    image_sets,
)
from app.models.job import jobs
from app.models.object_measures import detection_measures, segmentation_measures
from app.models.overview import look_findings, look_runs, project_boards, project_notes
from app.models.prediction import prediction_runs, predictions
from app.models.project import labels, project_members, projects
from app.models.qc import qc_consolidated, qc_sessions, qc_verdicts
from app.models.storage import storage_connections
from app.models.task import tasks
from app.models.user import refresh_tokens, users

__all__ = [
    # Users
    "users",
    "refresh_tokens",
    "personal_access_tokens",
    # Projects
    "projects",
    "project_members",
    "labels",
    # Tasks & Jobs
    "tasks",
    "jobs",
    # Images
    "images",
    # Temporary sets
    "image_sets",
    "image_set_additions",
    "image_set_images",
    "image_set_opened",
    "image_set_limits",
    # Annotations
    "image_tags",
    "detections",
    "segmentations",
    "detection_measures",
    "segmentation_measures",
    "keypoints",
    "pose_skeletons",
    # Suggestions of models
    "prediction_runs",
    "predictions",
    "class_suggestions",
    # Models that look at many images
    "auto_label_runs",
    "auto_label_images",
    # History
    "annotation_events",
    "version_snapshots",
    # Storage
    "storage_connections",
    # QC
    "qc_sessions",
    "qc_verdicts",
    "qc_consolidated",
    # Activity
    "project_activity",
    "annotation_work",
    # Overview of a project
    "project_boards",
    "project_notes",
    "look_runs",
    "look_findings",
    # Data Management
    "shared_images",
    "tag_categories",
    "tags",
    "shared_image_tags",
    "project_images",
    # Attributes
    "attribute_schemas",
    "image_attributes",
    # Exports
    "saved_filters",
    "dataset_version_images",
    "dataset_versions",
    "exports",
    # Imports from CVAT
    "cvat_imports",
    "cvat_import_projects",
    # BYOM
    "registered_models",
    # Image Quality
    "image_quality_metrics",
    "quality_jobs",
]
