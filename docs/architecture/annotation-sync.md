# Annotation sync (job mode)

How annotations get from the annotation page to API Core when a job is open. Without a job the page keeps everything in IndexedDB and nothing is synced.

## IDs

- **Front-end ID:** given to an annotation the moment it is drawn. API Core stores it in the attribute `frontendId`.
- **Row ID:** the UUID of the stored row, returned when the annotation is created. Updates and deletes need it.

## From an edit to a stored row

1. An edit changes the page's annotation store and is handed to the saver, `AnnotationSaver`.
2. For every edited annotation the saver remembers what the user wants stored and what the server is known to have. Whether that becomes a create, an update or a delete is decided at the moment of sending.
3. After the chosen interval (5 seconds unless changed), on leaving the page, and on "save now", it sends the differences of all images in one request to `POST /api/v1/jobs/{job_id}/annotations/sync`.
4. API Core applies the request in one transaction, commits, and answers with the images it stored and the row IDs of new annotations.

## When something goes wrong

- **Offline or a server error:** the edits stay pending and are sent again, with growing pauses of up to a minute.
- **The answer to a create is lost:** the saver first reads the image's rows and looks for its front-end IDs, so nothing is stored twice.
- **The server refuses an edit (4xx):** because a request is one transaction, the saver splits it until the refused edit stands alone. The others are stored, and the refused one is reported and not repeated until it changes or the user saves by hand.
- **An annotation was deleted by somebody else while it was edited here:** the edit is newer, so it is stored again as a new row.
- **Annotations are loaded while edits are pending:** the pending edits are laid over the loaded rows.

The header shows how many edits are not stored yet, and the image list marks the images they belong to.

## Request

```json
{
  "images": {
    "<image id>": {
      "detections": { "created": [], "updated": [], "deleted": ["<row id>"] },
      "segmentations": { "created": [], "updated": [], "deleted": [] },
      "keypoints": { "created": [], "updated": [], "deleted": [] }
    }
  }
}
```

## Files

- `apps/web/src/lib/annotation-saver.ts`, `annotation-payload.ts`, `annotation-store.ts`, `annotation-loader.ts`, with unit tests next to them
- `apps/api-core/src/app/routers/jobs.py` and `apps/api-core/src/app/services/annotation.py`
