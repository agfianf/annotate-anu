# API Summary

This document summarizes the main API surfaces. Use the live OpenAPI docs for full schemas:

- API Core: http://localhost:18711/docs
- SAM3 Inference: http://localhost:18710/docs

## API Core (FastAPI)

Base URL: `http://localhost:18711/api/v1`

### Auth

- `POST /auth/register`
- `POST /auth/login`
- `POST /auth/refresh`
- `POST /auth/logout`
- `GET /auth/me`
- `PATCH /auth/me` - Change your name or password. A new password ends every session at once but the one whose `refresh_token` you send along. Every access token from before the change is refused with 401, so that session has to get a new one from `/auth/refresh`
- `GET /auth/first-user-check`
- `POST /auth/tokens` - Create a personal access token: `name`, `expires_in_days` (1 to 365, 90 if left out), `is_read_only`. The answer is the only one that holds the token
- `GET /auth/tokens` - Your tokens, the expired and withdrawn ones included
- `DELETE /auth/tokens/{token_id}` - Withdraw one of your tokens

#### Personal access tokens

A program sends such a token as `Authorization: Bearer anu_pat_...`, in place of the access token from `/auth/login`, to API Core and to the SAM3 service. It has the rights its owner has at that moment, apart from the exceptions below. It is refused with 401 once it has expired or was withdrawn, and with 403 while its owner is deactivated; it works again if the owner is activated again. Changing the password does not withdraw tokens.

- A token cannot create, list or withdraw tokens, and cannot change the password. An admin's token cannot activate or deactivate accounts or change roles either, because an account made with a leaked token would stay when the token is withdrawn. All of those answer 403 and need a sign-in.
- A read-only token may use every `GET` route, and the few `POST` routes that change nothing: `/projects/{project_id}/exports/preview`, `/projects/{project_id}/images/bulk-tag/preview`, `/projects/{project_id}/tasks/preview`, `/projects/{project_id}/auto-label/selection`, `/projects/{project_id}/versions/preview`, `/projects/{project_id}/versions/preview/changes`, `/share/batch-info` and `/share/resolve-selection`. Everything else answers 403, running a registered model included. The SAM3 service accepts it, because it stores nothing.
- A new `POST` route is closed to read-only tokens until it is marked with `@only_reads` from `app.dependencies.auth`.
- Only a SHA256 hash of a token is stored. `last_used_at` is accurate to about a minute.

### Admin

- `GET /admin/users`
- `PATCH /admin/users/{user_id}/role`
- `PATCH /admin/users/{user_id}/active`
- `DELETE /admin/users/{user_id}`

### Projects, Labels, Members, Activity

- `GET /projects`
- `GET /projects/overview` (counts, last change, labels and first members of each project)
- `GET /projects/activity` (annotations per day by the caller and by others, without imported ones, and with those without an author counted for the assignee of their job; `days` 1 to 366, `time_zone` such as `Asia/Jakarta`)
- `GET /projects/previews`, `GET /tasks/previews`, `GET /jobs/previews` (a few pictures with their annotations; `ids` up to 24, `limit` 1 to 6)
- `POST /projects`
- `GET /projects/{project_id}`
- `PATCH /projects/{project_id}`
- `POST /projects/{project_id}/archive`
- `POST /projects/{project_id}/unarchive`
- `DELETE /projects/{project_id}`

- `GET /projects/{project_id}/labels`
- `GET /projects/{project_id}/labels/overview` (how many images and annotations use each label, with up to `examples` pictures of it, 0 to 8)
- `POST /projects/{project_id}/labels`
- `PATCH /projects/{project_id}/labels/{label_id}`
- `DELETE /projects/{project_id}/labels/{label_id}`

- `GET /projects/{project_id}/members`
- `GET /projects/{project_id}/members/overview` (the open jobs of each member and how far they are)
- `GET /projects/{project_id}/available-users`
- `POST /projects/{project_id}/members`
- `PATCH /projects/{project_id}/members/{member_id}`
- `DELETE /projects/{project_id}/members/{member_id}`

- `GET /projects/{project_id}/history` (who did what, the latest first; work on annotations is one entry for a person, a job and a day. `kind` is `work` for tasks and jobs, `annotations`, or `data` for the rest; `mine`, `limit` 1 to 100, `time_zone`, and `before` with the `next` of the page before)
- `GET /projects/{project_id}/activity` (the same entries as they are stored, without work on annotations)

- `GET /projects/{project_id}/board` (the panels of the caller's overview; `panels` is null while neither they nor a maintainer saved any, and `is_own` tells their own from the start of their role)
- `PUT /projects/{project_id}/board` (`save_for` is `me`, or for maintainers `annotators`, `maintainers`, `viewers` or `everybody`, which changes the start of these roles and no board of anybody's own)
- `DELETE /projects/{project_id}/board` (back to the start of the role)
- `GET` and `PUT /projects/{project_id}/note` (a note that only the caller can read, not even an admin)
- `GET /projects/{project_id}/overview/jobs` (every job by task, who worked on it last, and how far it is)
- `GET /projects/{project_id}/overview/people` (who is working, and their objects by day; for maintainers)
- `GET /projects/{project_id}/overview/objects-by-day` (objects made on each day, by the caller and by everybody together; `days` and `time_zone`)
- `GET /projects/{project_id}/overview/pace` (annotated images by week)
- `GET /projects/{project_id}/overview/look` (what is probably wrong, with samples; starts a new look in the background when the annotations changed since the last one)
- `GET /projects/{project_id}/overview/look/{kind}` (all images of one kind: `twice`, `large`, `speck`, `unsure`, `empty` or `bad_image`; with `approved` only those in approved jobs)
- `GET /projects/{project_id}/overview/objects` (objects of each label, their usual size, how many on an image and where)
- `GET /projects/{project_id}/overview/versions` (the latest versions, and what changed since the last one)

### Quality Review

- `GET /qc/sessions` (with `total_items` in images and, for reviews of crops, `total_crops`)
- `GET /qc/sessions/previews` (a few pictures of each session, those you still have to judge first; `ids` up to 24, `limit` 1 to 6)
- `GET /qc/sessions/{session_id}/queue` (the next images to judge, or with `item_key` one image, also when it is judged already)
- `GET /qc/sessions/{session_id}/roi-tiles` (the next crops to judge, or with `item_key`, up to 200 times, just these)
- `POST /qc/sessions/{session_id}/verdict` (sending it again replaces your earlier verdict; `tag` is the reason, at most 255 characters)
- `GET /qc/sessions/{session_id}/items` (judged images with their pictures; `verdict` can be given several times, `tag` picks one reason)

### Tasks and Jobs

- `GET /projects/{project_id}/tasks`
- `POST /projects/{project_id}/tasks`
- `GET /tasks/{task_id}`
- `PATCH /tasks/{task_id}`
- `POST /tasks/{task_id}/assign`
- `POST /tasks/{task_id}/archive`
- `POST /tasks/{task_id}/unarchive`
- `DELETE /tasks/{task_id}`

- `POST /projects/{project_id}/tasks/preview`
- `POST /projects/{project_id}/tasks/create-with-file-paths`
- `POST /projects/{project_id}/tasks/create-with-images`

- `GET /tasks/{task_id}/jobs`
- `POST /tasks/{task_id}/jobs`
- `POST /tasks/{task_id}/jobs/bulk`
- `GET /jobs/{job_id}`
- `PATCH /jobs/{job_id}`
- `POST /jobs/{job_id}/assign`
- `POST /jobs/{job_id}/unassign`
- `POST /jobs/{job_id}/start` - Begin a new job, or take up a returned one
- `POST /jobs/{job_id}/complete`
- `POST /jobs/{job_id}/approve`
- `POST /jobs/{job_id}/archive`
- `POST /jobs/{job_id}/unarchive`
- `DELETE /jobs/{job_id}`
- `POST /jobs/{job_id}/annotations/sync`
- `POST /jobs/{job_id}/annotations/batch` (reads the annotations and open suggestions of up to 100 images of the job, given as `image_ids`)

### Job Images and Annotations

- `GET /jobs/{job_id}/images`
- `POST /jobs/{job_id}/images`
- `POST /jobs/{job_id}/images/bulk`
- `GET /images/{image_id}`
- `PATCH /images/{image_id}`
- `DELETE /images/{image_id}`
- `GET /jobs/{job_id}/images/{image_id}/thumbnail`
- `GET /jobs/{job_id}/images/{image_id}/file`

- `GET /images/{image_id}/annotations`
- `POST /images/{image_id}/annotations/tags`
- `POST /images/{image_id}/annotations/tags/bulk`
- `POST /images/{image_id}/annotations/detections`
- `POST /images/{image_id}/annotations/detections/bulk`
- `POST /images/{image_id}/annotations/segmentations`
- `POST /images/{image_id}/annotations/segmentations/bulk`
- `POST /images/{image_id}/annotations/keypoints`

### Auto-label

A model looks at many images in the Celery worker, one run at a time. What it finds is stored as suggestions. Looking needs access to the whole project, changing needs the role maintainer. All paths start with `/api/v1/projects/{project_id}/auto-label`.

| Method | Path | Description |
| --- | --- | --- |
| POST | `/selection` | How many images a choice comes to, and five of them to try a model on |
| POST | `/try` | What a model finds on one image. Nothing is stored |
| POST | `/runs` | Start a run |
| GET | `/runs` | Runs that work or wait, and a page of earlier ones, filtered by `search`, `model` and `person` |
| GET | `/runs/previews` | The last pictures of up to 24 runs |
| GET | `/runs/{run_id}` | One run and how far it is |
| GET | `/runs/{run_id}/details` | What people decided, by label, the jobs still to review, and the images that failed |
| POST | `/runs/{run_id}/stop` | Stop it, or take it out of the line |
| POST | `/runs/{run_id}/continue` | Go on, with `retry_failed` also with the images that failed |
| DELETE | `/runs/{run_id}/open` | Delete the suggestions nobody has decided on |

### Dataset versions

A version is a frozen copy of the images and labels of a project, made by the Celery worker, one at a time. Looking and downloading need access to the whole project; creating, changing and sending one to a bucket need the role maintainer. All paths start with `/api/v1/projects/{project_id}/versions`.

| Method | Path | Description |
| --- | --- | --- |
| POST | `/preview` | What a version would hold now, and what it would leave out |
| POST | `/preview/changes` | How that differs from the newest version, with pictures |
| POST | `` | Create a version |
| GET | `` | The versions, filtered by `search` and `person` |
| GET | `/previews` | The first pictures of up to 24 versions |
| GET | `/{version_id}` | One version and how far it is |
| GET | `/{version_id}/details` | The buckets it was sent to |
| PATCH | `/{version_id}` | Change the note |
| DELETE | `/{version_id}` | Delete it, or cancel it while it is made. Its number is not used again |
| POST | `/{version_id}/check` | Check whether the image files are still the same |
| GET | `/{version_id}/compare` | How it differs from the version in `from` |
| GET | `/{version_id}/compare/images` | The images that are new, changed or gone |
| GET | `/{version_id}/compare/images/{image_id}` | One image in both versions |
| GET | `/{version_id}/compare/list` | All of them as CSV |
| POST | `/{version_id}/downloads` | Build the files, or send them to a bucket |
| GET | `/{version_id}/downloads/{download_id}` | How far that is. The file itself comes from `/exports/{download_id}/download` |

### File Share and Shared Images

- `GET /share` (browse)
- `POST /share/mkdir`
- `POST /share/mkdir-nested`
- `POST /share/upload`
- `GET /share/thumbnail/{path}`
- `GET /share/original/{path}`
- `POST /share/batch-info`
- `POST /share/resolve-selection`

- `GET /shared-images`
- `POST /shared-images/register`
- `GET /shared-images/{image_id}`
- `GET /shared-images/{image_id}/jobs`

### Project Pool and Explore

- `GET /projects/{project_id}/images`
- `POST /projects/{project_id}/images`
- `DELETE /projects/{project_id}/images`
- `GET /projects/{project_id}/images/available`
- `GET /projects/{project_id}/explore`
- `GET /projects/{project_id}/explore/objects`
- `GET /projects/{project_id}/explore/crops`
- `GET /projects/{project_id}/explore/sidebar`
- `POST /projects/{project_id}/sets/resolve` - Only reads. The job images, from any task and job, for a `scope` of filters, for `object_ids` or for `job_image_ids`, up to 2,000, with their jobs, labels and the objects that met the filters
- `GET /projects/{project_id}/sets` - The sets of the project, the newest first, with those in the archive, and how many it can have
- `POST /projects/{project_id}/sets` - Makes one. 409 when the project is full
- `PUT /projects/{project_id}/sets/limit` - Maintainers and above. From 1 to 1,000, with those in the archive
- `POST /projects/{project_id}/sets/delete` - Deletes the lists in `set_ids`, all or none. Maintainers can delete any, annotators those they made
- `POST /projects/{project_id}/annotations/batch` - Only reads. The annotations and open suggestions of up to 100 job images of any job of the project. Saving goes through the job of each image
- `POST /projects/{project_id}/polygons/simplify/preview` - Only reads. How many points the polygons have and would have with each of up to five `tolerances` (a share of the diagonal of the shape), with examples. At most one of `task_ids`, `job_ids` and `job_image_ids`; without any, the whole project
- `POST /projects/{project_id}/polygons/simplify` - Does up to 200 images or 2,000 polygons. Repeat it with the same `run_id`, a UUID of your own, and `next` as `after` until `next` is null. Approved jobs need `include_approved` and the role maintainer. The stored area and the measures of the objects are dropped
- `POST /projects/{project_id}/polygons/simplify/undo` - Gives the polygons of your own run their points back, for 30 days. Repeat it until `is_done`. What was edited since stays
- `POST /projects/{project_id}/images/bulk-tag`
- `DELETE /projects/{project_id}/images/bulk-tag`

### Tags, Categories, Attributes

- `GET /projects/{project_id}/tags`
- `GET /projects/{project_id}/tags/{tag_id}`
- `POST /projects/{project_id}/tags`
- `PATCH /projects/{project_id}/tags/{tag_id}`
- `DELETE /projects/{project_id}/tags/{tag_id}`

- `GET /projects/{project_id}/tag-categories`
- `GET /projects/{project_id}/tag-categories/with-tags`
- `POST /projects/{project_id}/tag-categories`
- `PATCH /projects/{project_id}/tag-categories/{category_id}`
- `DELETE /projects/{project_id}/tag-categories/{category_id}`

- `GET /projects/{project_id}/attributes/schemas`
- `POST /projects/{project_id}/attributes/schemas`
- `PATCH /projects/{project_id}/attributes/schemas/{schema_id}`
- `DELETE /projects/{project_id}/attributes/schemas/{schema_id}`

- `GET /projects/{project_id}/images/{image_id}/attributes`
- `POST /projects/{project_id}/images/{image_id}/attributes`
- `POST /projects/{project_id}/images/attributes/bulk`

### Exports

- `GET /projects/{project_id}/exports`
- `POST /projects/{project_id}/exports`
- `POST /projects/{project_id}/exports/preview`
- `GET /projects/{project_id}/exports/{export_id}`
- `GET /projects/{project_id}/exports/{export_id}/download`
- `DELETE /projects/{project_id}/exports/{export_id}`

- `GET /projects/{project_id}/exports/classification-options`
- `GET /projects/{project_id}/saved-filters`
- `POST /projects/{project_id}/saved-filters`
- `GET /projects/{project_id}/saved-filters/{filter_id}`
- `PATCH /projects/{project_id}/saved-filters/{filter_id}`
- `DELETE /projects/{project_id}/saved-filters/{filter_id}`

### Analytics

#### Boards of Explore
- `GET /projects/{project_id}/analytics/boards/images` - Statistics of the images that match the filters, with width, height, file formats, channels and the size of all files. `pixels=true` adds the colors of all pixels. Images into which nobody looked for their channels are counted in `channels_waiting`, and a worker does so after the answer
- `GET /projects/{project_id}/analytics/boards/annotations` - Statistics of the boxes and polygons on the images that match
- `POST /projects/{project_id}/analytics/boards/values` - Where up to 200 images stand in these charts

They take every filter of the gallery. Each chart leaves out its own filter and follows all others, and a bar counts what its range finds. See [Explore gallery](../features/explore-gallery.md#charts).

#### Dataset Statistics
- `GET /projects/{project_id}/analytics/dataset-stats` - Tag distribution, dimension/aspect ratio histograms, file size stats
- `GET /projects/{project_id}/analytics/enhanced-dataset-stats` - Consolidated stats with quality metrics (older; the web app uses the boards)
- `GET /projects/{project_id}/analytics/dimension-insights` - Dimension analysis and resize recommendations

#### Annotation Analysis
- `GET /projects/{project_id}/analytics/annotation-coverage` - Object count per image, density histogram
- `GET /projects/{project_id}/analytics/annotation-analysis` - Consolidated annotation stats with spatial heatmap
- `GET /projects/{project_id}/analytics/class-balance` - Label distribution and balance metrics
- `GET /projects/{project_id}/analytics/spatial-heatmap` - 2D grid density of annotation centers

#### Image Quality
- `GET /projects/{project_id}/analytics/image-quality` - Quality metrics summary and issue breakdown
- `POST /projects/{project_id}/analytics/sync-quality` - Sync quality records with project images
- `POST /projects/{project_id}/analytics/compute-quality` - Compute metrics for pending images (legacy)
- `POST /projects/{project_id}/analytics/start-quality-job` - Start background quality job
- `GET /projects/{project_id}/analytics/quality-progress` - Poll job progress (2-second interval)
- `POST /projects/{project_id}/analytics/cancel-quality-job` - Cancel running quality job

### Model Registry + Inference Proxy

- `GET /models`
- `POST /models`
- `PATCH /models/{model_id}`
- `DELETE /models/{model_id}`
- `POST /models/{model_id}/health`

- `POST /inference/text` - Supports `point_reduction` and `simplify_polygons` params
- `POST /inference/bbox` - Supports `point_reduction` and `simplify_polygons` params
- `POST /inference/auto`

## SAM3 Inference API (FastAPI)

Base URL: `http://localhost:18710/api/v1/sam3`

- `POST /inference/text` - Text prompt segmentation
- `POST /inference/bbox` - Bounding box prompt segmentation
- `POST /inference/batch` - Batch processing

Requests are `multipart/form-data` with images and prompt fields.

Every request except `GET /health` needs the access token of a signed-in user, the one that `POST /api/v1/auth/login` of api-core returns, or a personal access token. The server asks api-core at `CORE_API_URL` whether the token is valid and remembers the answer for a minute, except for a personal access token, which it asks about every time so that a withdrawn one stops at once. An empty `CORE_API_URL` turns the check off, for a setup without api-core.

### Polygon Simplification Parameters

All inference endpoints support polygon simplification:
- `point_reduction` (float, 0.0-1.0): Percentage of points to retain
- `simplify_polygons` (boolean): Enable/disable simplification

Example:
```bash
curl -X POST http://localhost:18710/api/v1/sam3/inference/text \
  -H "Authorization: Bearer $TOKEN" \
  -F "image=@image.jpg" \
  -F "text_prompt=cat" \
  -F "point_reduction=0.5" \
  -F "simplify_polygons=true"
```
