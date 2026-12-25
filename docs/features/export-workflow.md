# Export Workflow

This document describes exports created from Project > Explore. They hold the labels of the moment they are built. For data that a model is trained on, create a version in Project > Versions: its images and labels never change afterwards, two versions can be compared, and every download of it is the same. The endpoints are in [API specs](../development/api-specs.md#dataset-versions).

## Export Types

### Project Exports (API Core)

- Created from the Explore view with the Export Wizard.
- Processed by the API Core worker.
- Numbered and shown in Project > Versions, under Quick exports.
- Supports diffing across versions.

### Quick Export (annotation app)

- Runs in the browser from the annotation workspace.
- Outputs COCO JSON or YOLO TXT/ZIP for the current session.
- Not versioned and not stored in export history.

## Export Modes and Formats

Project exports support:

- Modes: `classification`, `detection`, `segmentation`
- Formats: `coco_json`, `yolo_detect` and `yolo_seg` for detection and segmentation, `manifest_csv` and `image_folder` for classification

Every image has one class and one split at most, and the preview counts them by the same rules as the file:

- The classes are the tags of the chosen category, or the user's own classes made of tags. The API refuses a `classification_config` that names neither. Without one, the classes are the labels given to whole images. An image with several classes gets the first by name.
- An image in tasks with different splits goes to test before val, and to val before train.

`image_folder` puts the image files in `images/<split>/<class>/`, with images without a split in `train`. Every split in the archive has a folder for every class, also an empty one, so that tools which number the classes by their folders give the same numbers in each split. torchvision's `ImageFolder` reads empty ones only with `allow_empty=True`. Images without a class are in no folder. `manifest.csv` lists all images, and its `archive_path` says where each one is, empty for those in no folder.

## Wizard Flow

1. Select export mode.
2. Configure mode-specific options.
3. Optional: snapshot filters from Explore.
4. Preview counts.
5. Create export and monitor status.

## Versioning and Metadata

- Exports store a point-in-time `filter_snapshot` and resolved metadata.
- COCO JSON includes `info.export_config` with export details.
- Version numbers increment per export mode.

## Export History and Diff

- History lists versions per export mode.
- Timeline view compares consecutive versions.
- Diff shows tag, label, and summary deltas (image counts, annotation counts, splits).

## Processing Stages

- API Core persists export config and queues a Celery task.
- Worker generates artifacts in `/data/exports` and updates status.
- UI polls for completion and offers download when ready.

## Diagram

Diagram source: `docs/architecture/export-workflow.mmd`.
