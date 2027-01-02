# Changelog

What changes in AnnotateANU for the people who use it or run it. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and version numbers follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). All five apps share one version number. The app shows it under its name in the menu on the left, and on a phone in the main menu.

## [Unreleased]

### Added

- **An image can have a class on the annotation page.** Every tag category of the project is a question there, with one answer per image, such as good or bad. The answers are the tags you know from Explore, so its filters and the classification export find them.
- **What a classifier says can be kept.** In the configuration of a project, under Models, choose which tag category it answers and which class is which tag, or let the category be made from its classes. Classify then suggests a class, which counts once somebody accepts it (`A`) and is not brought up again once somebody rejects it (`X`). Whoever looks at the class later sees which model said it and how sure it was.
- **Models are set up once per project:** the configuration of a project has a new part, Models. An owner or maintainer ticks which models people may use, and chooses for each one which class becomes which label, how sure it must be, and whether it draws boxes or outlines. Classes with the name of a label get that label by themselves, and the others are left out until they have one.
- **A standard for registered models:** a server that answers at `/info` and `/predict` is registered with its address and token alone. It says itself what it finds, and the health check takes over new labels and versions. When an answer does not follow the standard, the message says what is wrong with it. The guide to your own models (`docs/development/byom-integration.md`) describes it.
- **Registering a model shows what its server must do:** beside the form stand the requests the app will send, as curl commands, and the answer it expects for the kind you chose. Paste a curl command of your own and the address and token are filled in. A prompt to copy lets an AI add the endpoint to your code, or make a small server that translates for an API you already have.
- **Registered models can be edited:** in the menu of a row on the Models page, admins change the name, description, address, access token and kind. Before, a model had to be deleted and registered again, and projects lost their settings for it. The stored token stays hidden, and is removed when the address changes.
- **Try a model before you register it:** choose a photo, and see the boxes, outlines or classes on it, or what is wrong with the answer. The photo stays when you correct something, such as the token, so that you can try it again.
- **API:** admins can ask a model about itself (`POST /api/v1/models/look`) and let it answer for one picture (`POST /api/v1/models/try`) before it is registered.
- **Auto-label** keeps with each run which version of the model made it, if the model says so.

### Changed

- **Registering a model has five kinds:** image classifier, detector, instance segmentation, SAM3 and vision LLM. The first three follow the new standard and need an address, and a token if there is one. SAM3 now takes the address of another SAM3 service of this project, which did not work before. Moondream, models with made-up results and servers with other field names can be registered through the API only. Those you have keep working.
- **The annotation page no longer asks for the settings of a model.** Choose a model and run it: one line says what the project decided, with a link for those who may change it. Images outside a project keep the settings beside the tool.
- **Auto-label starts from the settings of the project.** Labels and how sure the model must be can still be changed for one run. The shape and the outline follow the project.
- **Auto-Detect leaves out classes that have no label.** When no class has one, it says so instead of running.
- **The Models page shows the kind of each model,** with the icon that the annotation page uses. The registration form, the list and the menu of the annotation page now call each kind the same.
- Classify always shows the five surest classes.
- **Photos on their side** are turned upright before any registered model gets them, so that the positions fit what you see. Auto-label did that already, the annotation page did not.
- `.pt` files that you upload or replace are registered by the new standard. Those from before keep working.

### Fixed

- **Classifiers from a `.pt` file** answer with a class. Before, the app said "Classified as ''" with 0%. A classifier whose answer holds no class is now an error instead of an empty one.

### Upgrading

- Two database migrations add the settings of the models to the projects and the suggestions for classes. There are no new settings in the `.env` files.
- Which class becomes which label was kept in each browser and is not carried over. Set it once per project, under Configuration, Models.
- Rebuild `model-server` together with `api-core`: new `.pt` files need both.

## [0.15.0] - 2027-01-02

### Changed

- **Every dropdown looks and works the same:** square, with the chosen row in light blue and a tick. Lists of 8 or more options have a search, and lists of labels, people and tags always have one. The arrow keys work everywhere, and in a list without a search so do Home, End and the first letter of a name. Escape closes only the list and not the dialog behind it. A list turns to the side with room and stays at its button while the page scrolls.

### Upgrading

- There are no database migrations and no new settings.

## [0.14.0] - 2027-01-02

### Added

- **Separate deployments on one machine:** `make production-deploy version=1.2.3` runs a release with its own data, keys and ports. It makes a backup, updates the database and checks that everything answers, and goes back by itself when the update fails. `make production-rollback` starts the version from before. `make dev-deploy` puts the code you work on in a second deployment beside it, which cannot reach the data of the first, and `make dev-refresh` gives that one a copy of the data without sign-ins and stored passwords. The section "Deployments" in `docker/README.md` says how to set them up and how to move a running stack.
- **A label for a copy of the app:** with `VITE_DEPLOYMENT_LABEL=DEV` in the build of the web app, or `ANU_LABEL` in a deployment, the menu and the browser tab say DEV and a line runs across the top of every page.
- **Ports of the compose file as settings:** `ANU_WEB_PORT`, `ANU_API_PORT`, `ANU_SAM3_PORT`, `ANU_MCP_PORT` and `ANU_POSTGRES_PORT`. Without them nothing changes.

### Upgrading

- There are no database migrations, and `make docker-up` works as before.
- Deployments are optional. A protected deployment, such as `production`, takes only releases from this one on.

## [0.13.0] - 2027-01-02

### Added

- **Overview of a project:** a project opens on a new first section. It greets you by name, says what matters most to your role, such as a job that came back or jobs that wait for your review, and has one button for it. Below is a board of panels with the state of every job, the latest jobs, the history, who is working, the pace and when all images are annotated, versions, labels, sizes, places, light, sharpness, tags and the temporary sets.
- **Your own board:** choose *Edit* to add panels, drag them, change their width or take them off. Everybody changes only their own. Maintainers can save a board as the start for all annotators, maintainers or viewers, and a board that somebody changed stays as it is. There are panels for the README, a private note that nobody else can read, and a filter from Explore.
- **Needs a look:** the overview finds objects that are drawn twice, that are far larger or smaller than others of their label, or that a model was not sure of and nobody confirmed, and images that are bad or were finished without an object. It shows samples, and opens all of them in Explore or as a temporary set to fix. Annotators see what is in their own jobs.
- **README and last job at the side:** two buttons on the overview open them without leaving it. Looking at a job does not start it.
- **Explore, *Save filter*** keeps the filters that are on under a name, for everybody in the project. Maintainers can delete saved filters on the overview.
- **History of a project:** from now on the server records who did what: tasks and jobs that are added, assigned, sent, approved or returned, labels, images, temporary sets, versions, members and imports, and how many annotations each person made, changed and deleted in a job. Nothing from before is filled in, except exports, which were recorded already. The overview of a project shows it.
- **API:** `GET /api/v1/projects/{id}/history` reads it, the latest first. Members who are limited to some tasks or jobs get what is about those, and only maintainers see how much somebody else annotated.
- **API:** below `/api/v1/projects/{id}`: `GET`, `PUT` and `DELETE /board`, `GET` and `PUT /note`, and `GET /overview/jobs`, `/people`, `/objects-by-day`, `/pace`, `/look`, `/look/{kind}`, `/objects` and `/versions`.

### Changed

- **Temporary sets, choosing several:** each set that you may delete has its checkbox all the time, and the heads of the open sets and of the archive choose everything below them. What is chosen can be archived, brought back or deleted at once. *Delete whole archive* stands where the archive begins, or *Delete all of yours* when some of it is of other people. The list stays open afterwards. This takes the place of the link *Delete several*.
- **The README** keeps its section, but a project no longer opens on it.

### Removed

- **API:** `POST /api/v1/projects/{id}/activity`. With it an annotator could write anything into the history; now only the server writes it.

### Upgrading

- There are two database migrations, `f7a8b9c0d1e2` and `a8b9c0d1e2f3`. They add three columns and five tables. Run `alembic upgrade head` in `apps/api-core/src` before the new `api-core` and its worker start, because saving annotations writes to one of these tables.
- Restart the worker (`api-core-worker`) too. It looks for what is probably wrong in a project, and without the restart *Needs a look* stays at *Looking*.

## [0.12.0] - 2027-01-02

### Changed

- **Names of browser tabs:** each tab is named after the page that is open, such as *Explore · Street signs*, *Jobs · Batch 3* or *Job 12 · Batch 3*, instead of *AnnotateANU: auto-annotate with any vision model* on every page.
- **Explore, an image leaves the list as soon as it stops matching the filters:** with *Not reviewed* chosen, a verdict takes the image out at once, and the same goes for a tag and the filters by tags, in the gallery, the large view and the list of objects. The number of images and the counts beside them follow at once too, and nothing waits for the server. The next image takes the place, so the keys `1` and `2` go on with it. *Undo* puts the image back where it was, and so does a change that could not be saved.
- **Explore, tags show at once** when they are added or taken off, also on many selected images.
- **Explore, scrolling on after a verdict** reads only the next images, and not all the ones before them again.
- **Explore, a selected image** has a thin edge with square corners in the colour of its review: blue while it is not reviewed, green when it is good and red when it needs a fix.
- **Explore, no file names on the images by default.** Hold the pointer over an image to read its name, or show the names again with *File name* in the filters. They are hidden once for everybody, also where they were shown before.

## [0.11.0] - 2027-01-02

### Added

- **Temporary sets are shared with the project:** the server keeps them, so everybody in the project sees the same list with who made each set, and the address of a set can be sent to a colleague. Annotators make sets and add to them. Who made a set or a maintainer finishes, archives and deletes it. How many images somebody opened is counted for each person. Two people can add to a set at once, and *Undo* takes out only what that press added. Who may annotate an image still depends on its job.
- **Room for temporary sets:** the list of sets shows as a circle how many of the sets a project can have are there, and says when it is almost full. *Delete several* deletes many at once: your own, or any as a maintainer. A maintainer can change how many a project can have, from 1 to 1,000, and is told what a higher number costs.
- **API:** `GET` and `POST /api/v1/projects/{id}/sets`, `PUT …/sets/limit`, `POST …/sets/delete`, and below it a single set, `/info`, `/additions` and `/opened`.

### Changed

- **Temporary sets, how long they are kept:** a set goes to the archive when nobody opened it for 14 days, and is not deleted any more. A project can have 200 sets instead of 20, with those in the archive, unless a maintainer chooses another number.
- **Temporary sets made before this version** were only in the browser they were made in. The list of sets there offers to move them to the project.

### Upgrading

- There is one database migration, `e6f7a8b9c0d1`. It only adds five tables. Run `alembic upgrade head` in `apps/api-core/src` before the new `api-core` starts, because Explore asks for the sets.

## [0.10.0] - 2027-01-02

### Added

- **Annotation page, several points of a polygon at once:** select the polygon, hold `Ctrl` (`⌘` on a Mac) and drag a frame around points to choose them. With `Shift` too, the frame takes points out again, and a click with `Ctrl` adds or takes out one. Drag one of them, or use the arrow keys, to move them all; `Delete` removes them. Each of these is one step to undo.
- **Simplify many polygons at once:** *Simplify* on the annotation page takes the points out of polygons that hardly change their outlines, for the selected ones, the image, the job, the task, the set or the whole project. The same is in the menus of a task, of a job and of the tasks of a project. Three levels show how many points they leave, with examples. Approved jobs are left out, unless somebody who may approve them asks for it. A run can be stopped, and undone for 30 days; polygons that were edited since stay as they are.
- **Annotation page, shapes that overlap:** *Overlaps* beside the list, or the key `O`, marks where shapes overlap, lie inside each other or touch. Go through the pairs with `[` and `]`, or take all at once, and merge them, cut what they share from the larger or the smaller one, or delete the smaller one. Pointing at a button shows the result. A hole stays connected to the outline by a line, because a polygon has one outline.
- **API:** `POST /api/v1/projects/{id}/polygons/simplify` takes points out of the polygons of tasks, jobs, job images or the whole project, `…/simplify/preview` says what it would do, and `…/simplify/undo` takes a run back.

### Changed

- **Annotation page, `Ctrl` and a double-click no longer remove a point of a polygon.** A double-click without `Ctrl` still does.

### Upgrading

- There is no migration and no new setting. Rebuild `api-core` and the web app together: *Simplify* needs the new endpoints.
- Polygons that *Simplify* changes lose the measures of their objects. Press *Measure* in Explore again afterwards, if you use these charts.

## [0.9.0] - 2027-01-02

### Added

- **Sets, to repair images of many jobs in one go:** *Annotate N images* in Explore opens everything that the filters found, or what you selected, together on the annotation page, whatever tasks and jobs the images are in. The boxes and polygons that met the filters are selected when an image opens, and *Zoom to matches* brings them close. The left and right arrow keys, or `D` and `F`, go from image to image; an arrow key moves a shape only after you clicked one. Every change is saved in the job of its image. A job that is approved can only be looked at, except by those who may approve it. An image stays in the set after it is fixed. The set opens in a tab of its own, which says that it is temporary and how many days are left. *Finish set* asks first, says how many images you opened, and marks them as good if you leave that ticked; the jobs keep their status. *Add to set* puts more images into a set, says what was added and can take it back.
- **List of temporary sets:** *Open set* above the gallery goes to the tab of the newest set, and the arrow beside it lists all sets of the project, to open, archive or delete them. A finished set goes to the archive, where it stays until you delete it. The others are kept for 14 days. A project can have 20 sets of up to 2,000 images each, only in the browser they were made in. Deleting a set never deletes images or annotations.
- **Explore, selecting objects:** boxes and polygons in the view *Objects* can be selected like images, to annotate them as a set.
- **Explore, matches stand out:** with a filter about objects, such as a label or a polygon size, the objects that met it have a bright second outline, small ones a ring, and the others step back. The corner of each image says how many match, such as *1 of 4*.
- **Explore, basic information of the images:** *Images* in Analytics shows width, height, file size, aspect ratio, image size, format and channels, and filters by each of them. *Annotations* shows and filters which images have annotations.

### Changed

- **Explore, Analytics in place of *Add chart*:** the charts are behind a strip at the right edge with *Images*, *Objects* and *Annotations*, and the key `G` opens and closes them. A chart of numbers has counts at the side, values below, a bar with two handles and fields for exact numbers.
- **Explore, panel on the left:** labels, tags and the other filters show their share as a bar. The numbers at the tags are those of the images found and no longer of the whole project. Width, height and file size moved to Analytics; links with these filters still work. What is written on the images, such as their size, is under *Display*.
- **Explore and Files, pointing at an image:** only the half below the pointer gets a light tint and an icon, blue above to select and dark below to open. The words are gone.

### Upgrading

- There is no migration and no new setting. Restart the worker (`api-core-worker`) together with `api-core`: it reads the number of channels from the files of images that are there already, once per project, when somebody opens *Images* in Analytics. Until then these images count as *Unknown*.

## [0.8.0] - 2027-01-01

### Added

- **Explore, statistics of the images:** the chart *Images* (before: *Dataset statistics*) shows red, green and blue for each image or for all pixels, every image as a dot in its own color, brightness, sharpness, contrast, colorfulness, overall quality, uniqueness, image size, aspect ratio, file size, problems and tags. Striped areas are what the quality check calls a problem.
- **Explore, statistics of the annotations:** the chart *Annotations* (before: *Annotation analysis*) shows where the boxes and the polygons are, their sizes, the size of each label, box shapes, points of a polygon, how much of its box a polygon fills, objects per image, box width against height, and which labels appear together.
- **Explore, statistics of the objects:** the chart *Objects* shows red, green and blue, brightness, sharpness, contrast, colorfulness and size of every single box and polygon. Only the pixels inside the shape count, in their original size, so it finds the dark, blurred or oddly colored objects on images that are fine as a whole. *Measure* above the charts starts it in the background: about 20 seconds for 369 photos of 12 megapixels. An object whose shape changes is measured again with the next *Measure*.
- **Explore, every chart filters the images:** click a bar or drag over a part of a chart, and the gallery and all other charts follow. A bar finds exactly the images it counts. The same again takes the filter off. Grey shows all images behind the chosen ones, and the image under the pointer is marked in the charts. The arrow keys, Shift and Enter do the same.
- **Explore, review:** every image of a project can be marked *Good* or *Needs a fix*. The button *Review* turns the grid into a review: drag over the images that need a fix, then *Approve the other* ones that were on the screen at once. In the large view, `1` is *Good*, `2` is *Needs a fix*, and the next image follows. `Z` takes the last verdict back. The marks are kept with the project for everybody, can be filtered for, and go along into saved links and exports.
- **Explore, selecting:** the upper half of an image selects it and the lower half opens it, as in *Files*. A drag takes every image from the first to the last one touched, and the page scrolls along at its edge. *Good* and *Needs a fix* are in the bar of the selection too.
- **Explore, large view:** it fills the window, with the images before and after as a strip below. The wheel, `+`, `-` and a double click zoom in, and then the image comes in its full size. Point at a label in the list to see only its shapes.
- **Explore, highlight:** the button with the sun above the images, and in the large view, darkens everything outside the boxes and polygons. The key is `H`. The arrow beside it has the five levels of the annotation page for how dark it gets. Both were hidden in the filter panel before, with three levels.
- **Explore, looks for the shapes:** *Fine*, *Outline*, *Bold*, *Filled* and *Named*, as on the annotation page.
- **Explore, objects:** the switch *Objects* shows every box and polygon on its own, on black, in a tile of its own shape, with its label and its size. It follows all filters: with a label chosen, only objects of that label are there. *Original* shows what is around each object. A click opens the image with the object marked, and from there the annotation can be corrected; its picture is then a new one. The keys are `O` and `H`. With charts open, the chart *Objects* comes to the front, and *Images* again when the images are back.
- **Worker:** when a job is completed, the worker cuts out its objects ahead of time, two images at once. An object that is not ready is cut when somebody looks at it. The small pictures are in the folder `objects` of the thumbnail cache, about 10 kB each. Those that nobody looked at for 30 days are deleted, and the folder can be deleted at any time.
- **API:** `GET /api/v1/projects/{id}/explore/objects` lists the single objects for any filter, and `GET …/explore/crops` sends the pictures of several of them in one answer.
- **API:** `GET /api/v1/projects/{id}/analytics/boards/images`, `/boards/objects` and `/boards/annotations` have the numbers of these charts for any filter, and `POST …/boards/values` says where single images stand in them. New filters: `laplacian`, `colorfulness`, `warmth`, `box_size`, `box_ratio`, `box_width`, `box_height`, `polygon_size`, `polygon_points` and `polygon_fill`, each with `_min` and `_max`, and `box_region`, `polygon_region` and `labels_together`.
- **API:** `POST /api/v1/projects/{id}/analytics/object-measures` measures the objects that were not measured yet, `GET` says how far it is, and `DELETE` stops it. New filters about one object, box or polygon: `object_size`, `object_red`, `object_green`, `object_blue`, `object_brightness`, `object_contrast`, `object_laplacian`, `object_colorfulness` and `object_warmth`, each with `_min` and `_max`.
- **API:** `PUT /api/v1/projects/{id}/images/review` saves verdicts, the filter `review` finds them, and `GET /api/v1/share/thumbnails` sends several thumbnails in one answer.

### Changed

- **Explore, room for the charts:** on a wide window they take up to half of it, in up to four columns. The line beside them changes the width, also with the arrow keys, and a double click resets it.
- **Version:** the menu on the left shows the version under the name. A click opens this changelog.
- **Explore has the look of the other pages.** The filter panel, the charts, the export and the dialogs follow `DESIGN.md` too.
- **Explore, annotations:** lines are sharp at every size and have a thin dark edge, so that they stay visible on any picture. Names no longer cover each other.
- **Explore, the bar of the selection** has a light ground, a blue edge and coloured buttons, so that it stands out from the images below it.
- **Explore, tags on the images** are smaller, without the coloured square before the name, so that more names fit.
- **Image quality, the check is much faster:** 369 photos of up to 12 megapixels take about 20 seconds instead of about 22 minutes, with the same results. The worker measures up to 8 images at once and needs about 2 GB of memory meanwhile.
- **Explore is faster:** thumbnails come 24 at a time instead of one by one, which fills the first screen sooner far away from the server. With small tiles, scrolling is more than twice as smooth and shows half as many empty tiles.
- **API:** `GET …/analytics/quality-progress` has `is_stalled`, which is true when the check has not moved for a minute, and `progress_pct` counts the images that could not be read too. `POST …/analytics/start-quality-job` replaces such a check.
- **API:** the filters `longer_side_min` and `longer_side_max` are new. In `dimension_histogram`, `max` now belongs to the bar, so that a bar ends at 639 when the next one starts at 640. The same goes for `aspect_ratio_histogram`, in steps of 0.001.

### Fixed

- **Image quality, the check moves and can be stopped:** with large photos, *Checked 0 of 369 images* stood still for minutes, and *Stop* threw away everything that had been measured. The number now moves after every image or every second, *Stop* keeps what was checked, and the next *Check* goes on with the rest. When nothing has moved for a minute, for example because the worker was restarted, the page says so, and the check can be started again. Before, such a check blocked every later one. *Stop* also works for the check that starts by itself after an upload, where it answered with an error.
- **Image quality, near-duplicates:** both images of a pair are marked, also when they were measured at different times. Before, only the later one was.
- **Explore, charts opened several times:** *Add chart* now goes to a chart that is already open. Layouts that had one several times are cleaned up when they load.
- **Explore, the charts follow the filters.** Before, they always counted all images of the project.
- **Image quality, sharpness:** it was cut off at 1.00, which nearly every sharp photo reached. The chart uses the uncut value now.
- **Explore:** a click to open an image could hit the button that takes a tag off, which appears under the pointer. That button now waits half a second before it takes a click.
- **Explore, a new tag for selected images** was created but not put on them, although it looked finished. *Create and add* now does both, together with the tags chosen before it.
- **Files:** after a drag that ended outside of the images, the next press of Space on an image did nothing. It selects again.
- **Explore, size chart:** choosing a bar under *Dataset statistics* > *Dimensions* shows exactly the images it counts. The bars count the longer side, but a chosen bar limited the width and the height, so that an image of 1000 × 500 px disappeared from its own bar. The filter is called *Longer side*, and links and exports carry it. Links and exports from before keep their width and height.
- **Explore, aspect ratio:** choosing a bar shows exactly the images it counts. Images that were registered since the filter exists had no stored ratio, so the chart counted them but the filter never found them. It now computes the ratio from width and height. An export with this filter that runs again can therefore have more images than before.

### Upgrading

- There is a database migration, which adds three columns to `project_images` for the verdicts. A second migration adds measures of the images and of the polygons, and fills those of the polygons that exist already. It takes about half a minute for 100,000 polygons, and nobody can save annotations meanwhile. A third one adds two empty tables for the measures of the objects. Run them before the new version starts: `docker compose -f docker/docker-compose.yml run --rm api-core sh -c 'cd src && uv run alembic upgrade head'`, with a second `-f docker/docker-compose.override.yml` if you have one. Then rebuild the images of `api-core`, `frontend-prod` and, if you use it, `mcp-server`.
- `api-core-worker` now needs the volume `thumbnail-cache` and the setting `SHARE_THUMBNAIL_CACHE_DIR`. Both are in `docker/docker-compose.yml`, so make the container anew with `make docker-up`; a restart is not enough. If you run it another way, give it the same folder as `api-core`.
- The chart *Objects* is empty but for the sizes until somebody presses *Measure* in the project. Restart `api-core-worker` with the new version first.
- Images that were checked before are checked once more, for the uncut sharpness and the colors of all pixels. It starts with *Check* above the charts in Explore, and with the next upload to the project. Until then *All pixels* leaves those images out, and *Sharpness* the sharpest of them. All other charts work at once. Restart `api-core-worker` with the new version, together with `api-core`: *Stop* and the progress of the check need both.

## [0.7.0] - 2027-01-01

### Added

- **Annotation, labels at the tool:** a click on *Rectangle*, *Polygon* or *Magic Select* also opens the list of labels beside it. Choose one by a click, by its number or by typing, or just start drawing with the label in use, whose colour the tool shows. The keys `R`, `P`, `N` and `G` open no list.
- **Annotation, looks for the shapes:** *Fine*, *Outline*, *Bold*, *Filled* and *Named* are one click away below the list, and in the bar beside it when the list is closed. What you set by hand under *Details* stays there as *Yours*.

### Changed

- **Annotation has the look of the other pages.** The project, the task and the job stand in the header, and the first two are links. The position of the image, the number of annotations and the arrows are there once.
- **Annotation, model:** it is chosen on the left, above the AI tools that ask it. Detection, segmentation, classifier, SAM3 and vision LLM each have an icon of their own, in the list and on the button.
- **Annotation, saving:** a cloud in the header says whether everything is stored, and shows words only when something is wrong. A click on it has *Save now*, the time of the last save and how often to save.
- **Annotation, export:** in a job, *Export* is in the menu at the end of the header.
- **Annotation, zoom:** the buttons are in the corner of the image only. The keys `+`, `-` and `0` work as before.
- **Annotation, selected annotations:** *Change label* applies the label at once, without *Apply*.

### Upgrading

- There is no migration. Only the web app changed: rebuild the image of `frontend-prod`.

## [0.6.0] - 2026-12-31

### Added

- **Home, new:** your next job with its one button, your jobs to do and to review, and four charts. *Waiting time* shows every job of yours as a square on the day since which it waits. *Progress* shows the projects that changed last, *Quality* how many of the judged images and crops are good, and *Annotations per day* what you and others made in the last 12 weeks. Every chart says in a sentence what it shows and leads to where you act on it.
- **Annotations remember who made them.** Until now only accepted suggestions did. In the chart, an older annotation counts as made by whoever its job is assigned to.
- **README:** long ones have a list of their sections on the right, and links to a heading work. While you write, the finished page stands next to the text.
- **API:** `GET /api/v1/projects/activity` counts the annotations of each day, yours and those of others.

### Changed

- **A new look for every page except Annotation and Explore:** one white sheet with thin lines instead of boxes, almost square corners, a serif for titles, ticks for progress, and a dot with a word for every status. The rules are in `DESIGN.md`.
- **Main menu:** five entries instead of seven. Buckets are a tab of *Files*, and *Users* is in the account menu at the bottom left. When the menu is folded, the logo becomes the button that opens it as soon as the mouse is on it. It slides open and shut.
- **Jobs:** *Accept* and *Return* are in the menu at the end of a row, and on the page of the job. The button in the row is *Review*.
- **Projects:** *Show archived* is behind *Filter*. The number of a project is in the tooltip of its name. The name of a project stands in a box like one drawn around an object, in the colour of its picture. On the page of a task, a line leads from there to the tasks and to the task.
- **Users:** new accounts stand first in the list, with an *Approve* button. Deleting an account is in the menu at the end of its row.
- **Profile:** the fields for a new password open with *Change password*.
- **Home no longer has** the greeting, the number tiles, the donut, the shortcuts and the filter by status.

### Upgrading

- There is no migration. Rebuild the images of `api-core` and `frontend-prod` together. `api-core` has the new package `tzdata`, and the web app two new fonts, so a dev container needs `bun install` or a rebuild.

## [0.5.0] - 2026-12-30

### Added

- **Annotation page, list:** search by label, type, number, `ai`, `manual` or `tiny`. Hold Alt and click the eye of a label to see only that label, and again to see everything. Double-click a line, or press `Z`, to zoom to a shape. With a search in the suggestions, accepting and rejecting many is about those found.
- **Annotation page, copying:** `Ctrl+C` copies everything that is selected, `Ctrl+V` pastes it at the pointer, or at the same place when you have gone to another image, and `Ctrl+D` duplicates. Copies keep their labels and attributes; where the label no longer exists, they get the label chosen for new shapes. They stay on the image, also when it is smaller than the one they come from.
- **Annotation page, finding work:** the bar above the thumbnails says how many images have annotations. `Shift+F` goes to the next image without any, and `Shift+A` to the next one with open suggestions.
- **Annotation page, polygons:** click or drag an edge of a selected polygon to add a point there. The menu of the right mouse button makes an outline simpler, a little or a lot. While you draw, the number of points and the size are shown.
- **Annotation page, zoom:** buttons at the bottom left of the image show its size and fit it to the screen or show it at its real size. Zoomed in, a small map shows where you are; press or drag on it to move. Large images can be zoomed in further than before.

### Changed

- **Annotation page, highlight mode:** it is a button at the top of the annotation list, also when the list is folded away, and the `H` key. How dark the rest gets is chosen right below it while it is on. It was at the end of the Appearance section before.
- **Annotation page, far from the server:** opening a job, exporting and looking for duplicates load the annotations of up to 50 images with one request instead of one request for each image.
- **Annotation page, copying a single shape:** the copy keeps the label of the original, instead of getting the label chosen for new shapes. On another image it goes to the same place instead of to the pointer.
- **Saving many changed annotations of an image at once** takes the server a few statements instead of two for each of them.

### Upgrading

- There is no migration. Rebuild the images of `api-core` and `frontend-prod` together, because the annotation page needs a new address of `api-core`.

## [0.4.0] - 2026-12-30

### Added

- **Home:** shows workspace KPIs (overall annotation progress, open jobs with returned-work alerts, pending reviews, and active workspace summary), interactive charts (project completion and dataset volume bar chart with Progress % / Volume toggle, overall coverage donut, job queue status breakdown, and quality review verdict distribution), a priority spotlight card for your next job, filterable/searchable job queue, open quality reviews, and recently active projects with one-click jumps to Tasks and Explore.
- **Explore:** one-click **Overlays** toggle in the gallery bar and keyboard shortcuts (`/` to search, `F` to toggle filters, `A` to toggle annotation overlays, `[` and `]` to step thumbnail size).
- **Files:** instant inline filename filter (`/` to focus) to search within large folders without extra server requests.
- **Projects and Jobs:** `/` focuses the search field right away.

### Changed

- **Explore:** rows below the screen load ahead at low priority, so fewer tiles are grey while you scroll. An image you open shows its small picture at once, until the sharp one is there. Annotations are drawn with fewer elements, and filters by number of objects answer sooner.
- **Files:** rows below the screen load ahead, and an image you open shows its small picture at once. The browser keeps up to 1,200 thumbnails, and the server makes a new thumbnail only once when several people ask for it together.
- **Quality:** open reviews load ahead while you read the list.

### Upgrading

- There is no migration. Rebuild the images of `api-core` and `frontend-prod`.

## [0.3.0] - 2026-12-30

### Changed

- **All pages open faster, most of all far from the server, such as over a VPN:** while you read a page, the app loads what you are likely to open next, such as the pages of the menu, the first projects, tasks and jobs of a list, and Explore. A page you have seen shows what it knew at once and updates behind it. A browser that is set to save data loads nothing ahead.
- **Annotation page:** a job opens with a small version of the image, which gives way to the image itself as soon as that has arrived. Images you have opened before are not downloaded again unless they changed.
- **Home** asks for your jobs once instead of project by project, looks through all of your projects, and lists up to 100 jobs to do and 100 to review.
- **Production web app (`frontend-prod`):** it calls the address it was opened from, so one image works under every host name.

### Fixed

- **Production web app:** it finds the API again after the API's container was rebuilt, without a restart of its own.

### Upgrading

- There is no migration. Rebuild the images of `api-core` and `frontend-prod`.
- Take `VITE_SAM3_API_URL` and `VITE_CORE_API_URL` out of `frontend-prod` in your `docker-compose.override.yml`: with them, every call takes twice as long. Then run `make docker-up-prod` and open port 3000.

## [0.2.1] - 2026-12-30

### Fixed

- **Project tags:** a click on a suggested tag no longer also saves the letters typed before it, the capitals of a tag can be corrected, and saving keeps the tags that somebody else added to the project in the meantime. A long list of tags above the projects scrolls instead of covering them.
- **Projects, Tasks and Jobs:** point at a card or a row to read what it has no room for: all tags of a project, everybody who works on a task, and the whole reason why a job was returned.

## [0.2.0] - 2026-12-30

### Added

- **Import from CVAT:** admins bring the projects of a CVAT 1.x server over with the new button on Projects, with tasks, jobs and their states, labels, attributes, boxes, polygons, image tags and pictures. Sign in with a CVAT account, choose projects, and a check says what comes over and what does not before anything is stored. It works on the server, so you can close the page, stop it, and go on later. Nothing is changed in CVAT. Photos that lie on their side there come over upright with their labels, and TIFF images get a copy that browsers can show. For a whole server there is a command that reads the images where they are, without a copy. See `docs/development/cvat-import.md`. Run `uv run alembic upgrade head` and restart the worker when you update.
- **MCP server for AI agents:** connect Claude or another MCP client, and it can find and look at images, have SAM3 look for objects, send a model over many images, suggest labels, check quality, review and export, with your rights and no more. What it finds waits as a suggestion until somebody accepts it, and it asks before it deletes or approves anything. Sign in with `make mcp-login` or an access token from your Profile page; the setup is in `docs/development/mcp-server.md`.
- **MCP server, dataset versions:** an agent can list the versions of a project, look at one, preview what a new one would hold and leave out, create it, tell what changed between two of them down to single images, and save one as YOLO, COCO or CSV on your computer.
- **Landing page:** the crystal logo turns above the headline, lights up when the search finds something, and can be spun and dragged. The pause button stops it together with the photos.
- **App and mobile menu:** the logo in the app turns too, and looks at the pointer when it comes near.
- **Home** opens with a list of your next jobs, returned work first with the reviewer's words, next to the jobs that wait for your review and your projects.
- **Projects** are roomy cards with people, progress and an **Open** button. All cards are equally high, whatever a project has. A click on the number of labels shows them above the card. Each project has its own picture, from thirteen patterns in twelve sets of colours, that moves slowly, and stands still for people who asked their system for less motion. No pictures of a project are shown in the list or on Home. The list can be put in order by last change, name or progress.
- **Project tags:** owners and maintainers give a project tags from the menu on its card, such as a client or a season. Everybody who sees the project sees them. Click tags above the list to see only the projects that have all of them, or find a tag with the search. Run `uv run alembic upgrade head` when you update.
- **Tasks:** a large row for every task, with a picture, who has it, its status, its progress and an **Open** button. A click anywhere on the row opens its jobs. Search and order are above the list, all filters are behind one **Filter** button, and splits without tasks are left out. The details, the assignee, the split and archiving are in the menu at the end of the row.
- **Jobs:** one compact line for every job, with an **Open** button that says Start, Continue or Fix when the job is yours. Return and Accept show only on jobs that wait for a review, and everything else, such as Mark as done, is in the menu at the end of the line. New are a search and a choice of order.
- **Files** shows the images of a folder as a gallery. Drag across images to select them, or click the lower half of one to open it at full size with its details.
- **Configuration** shows one part at a time: Labels, Members or Settings. Every label comes with its number key, examples cut out of your images, and the number of images it is on, with a search and a filter for labels nobody has used yet. The details open in a panel on the right.
- **Members:** you see everybody's open jobs and how far they are, and an owner can change a role in the list.
- **Quality:** the list shows pictures and the results of every review so far. While you judge, a film strip shows the last and the next images, labels can be hidden, and after Refine or Bad you can say what needs work with the keys 1 to 4. When all is judged, a gallery shows what needs work, by verdict and reason.
- **Annotation page:** the labels are buttons above the image, each with its number key. When there are too many, the rest are in a list with a search. The size of the image is shown when you point at its name.
- **AI suggestions:** in a job, what a model finds with a text prompt, boxes or Auto-Detect is a suggestion, drawn in dashes, until somebody accepts it. Accept with A, reject with X, or accept with another label with 1 to 9. The new Suggested tab accepts everything from a confidence of your choice, on one image or in the whole job, with examples from just above and below it, and you can undo it. What you rejected does not come back when a model runs again.
- **Auto-label:** a new tab in every project sends a model over many images. It works on the server, so you can close the browser. Try it on five images first and move the line for how sure it has to be, then start. What it finds waits as suggestions. Every run shows how far it is, can be stopped and continued, and tells how often the model was right for each label once people accept and reject. SAM3 and your own detection and segmentation models can do it, and owners and maintainers of a project can start it. Explore has a button for the images you selected or filtered.
- **Versions:** a new tab in every project freezes the images and labels of a moment, so it stays clear what a model was trained on. Before you create a version you see what is new, changed and gone since the last one, and what is left out and why. Two versions can be compared image by image, and a version downloads with the same labels every time, as YOLO, COCO or CSV, to your computer or to a bucket. If an image file was replaced or lost since then, the download with images says which one instead of handing out something else. Owners and maintainers create versions, everybody who can see the whole project can look at them and download them.
- **Access tokens:** under Profile you can create a token with which a script or an AI agent works as you, without your password and without signing in again every 30 minutes. It is shown once, lasts up to a year, can be made read-only, and stops at once when you withdraw it. It cannot change your password or create more tokens, and an admin's token cannot activate accounts or change roles. Run `uv run alembic upgrade head` when you update.
- **Explore** shows suggestions as dashed shapes with their own count on each image, and a new filter finds the images with open suggestions.
- **Dark theme** for every page, the landing page included. Choose light, dark or like your device in the menu behind your initials, or in the main menu on a phone. It starts light, and each browser keeps its own choice.
- **Sign in:** a click on a field, and signing in, draw detection boxes on the form. They appear at once, without movement, for people who asked their system for less motion.
- **Magic Select:** Alt and a click leave a part out of the object you just made, Shift and a click add one. Undo goes back one click at a time.
- **Text prompt:** write several names with commas, such as "car, wheel". SAM3 looks for each of them, and a name that is also a label gets that label.

### Changed

- **New frame:** a menu on the left and one bar on top of every page. The menu shows names on a wide window and is a narrow strip of icons on a smaller one; the button next to the logo switches between the two, and the browser remembers it. A project's sections are in that bar, which leaves more room for the images in Explore. Your profile, signing out and the version number are in the menu behind your initials at the bottom left.
- **Large screens:** lists, tables and forms stop at 1440 px and stay in the middle, so the name of a task is no longer far from its progress and buttons. Explore, Files, reviews, new auto-label runs and comparing versions still use the whole window for images.
- **Lists, cards and buttons** line up on one left edge on every page, and headings, buttons and menus have the same size everywhere. Board columns are light grey so the cards stand out, a project without images no longer shows an empty progress bar, and Files, the board and archiving have icons of their own. A new project's README starts with plainer text.
- **Exports, counts and reviews** hold labels only. What models suggest is in them once it is accepted, where it used to go in right away. Shapes that models made before this version stay labels. Magic Select still makes a label at once.
- **History** became **Versions**. The exports you make in Explore are there under Quick exports, and are now called Export 1, Export 2 and so on. Old links still work.
- **Mark as done** says how many suggestions in the job are still open, and on which images.
- **Deleting a label** now tells you how many annotations in how many images go with it.
- **Quality:** a verdict shows the next image at once and is saved behind it. If saving fails, the page says so and tries again when you ask, and it warns before you leave or sign out with verdicts that are not saved.
- **Members** are added, changed and removed by the owner of a project or an admin. Maintainers no longer see buttons for it, which the server always refused.
- **Labels and tags** have soft colours with dark text instead of full ones, and the other way round in the dark theme. Outlines on the images keep the full colour.
- **Explore:** the filter panel is quieter, and folds to a strip that opens it again at any section. On a narrow image the file name is below the number of annotations, where it used to be cut to a few characters.
- **Explore is faster in big projects:** the counts beside the gallery appear up to seven times sooner after you set a filter, and changing the tags of a few images no longer reads the whole gallery again. A tab in the background loads the first images only, where it used to load the whole project.
- **Annotation list:** rows with a warning keep the warning sign but have no red or yellow background any more.
- **Annotation page:** the two scroll bars round the page are gone.
- **Tasks:** the split of a task is changed in its menu or in the details, and the number of jobs is in the details and on the board. Its last change is now also the last annotation in it.
- **Files:** selecting every image in a folder no longer selects the folder itself, so deleting them leaves the folder.
- **Crystal logo:** it now runs smoothly on computers without a graphics card, and also turns in browsers without 3D support, where it used to be a still picture.
- **SAM3 needs a signed-in user.** Its server answered everybody who could reach the port. Without an account the AI tools on the annotation page no longer work, and scripts that call the server have to send an access token.
- **Profile:** a new password signs you out on every other device at once. The AI tools of SAM3 can answer there for up to a minute more. The device you change it on stays signed in, and your access tokens stay valid until you withdraw them. Run `uv run alembic upgrade head` when you update.

- **Charts in Explore** are easier to read. Every bar has its number, tabs and axis labels are no longer cut off, and the filter button for the bars you choose is next to the chart's title. "Class Balance" is now "Tags", and the scores for balance and completeness that could contradict each other are gone.
- **Image quality in Explore:** one button checks all images that were not checked yet. There were two, and the first only registered them.
- **Exports, timeline and comparison:** each export says in words what changed since the one before, and the comparison lists the old and the new number next to each other. An export can be deleted from the timeline as well.
- **Home** no longer shows totals over all your projects. Every project card has its own.
- **Deleting a label that is in use** asks one question: which label gets its annotations, or whether they go too.
- **Quieter pages:** counts are plain numbers, a task without images says so where it showed 0%, and an empty page has one button to start with instead of two.
- **Running the web app from source** takes Bun 1.5 or newer instead of Node and npm. The Docker images bring it along.
- **Docker without a GPU:** `make docker-up-lite` starts everything but SAM3 and the model server, and `SAM3_MOCK=true` lets the SAM3 service answer with invented shapes, without a download or a Hugging Face token. On a machine without an NVIDIA GPU, start that service with `make backend-run-mock`, or drop the GPU in `docker/docker-compose.override.yml` as its example shows. It is for development, not for annotating.
- **Docker builds** keep downloaded packages between builds, so a rebuild after an update is quicker. The image for the web app in development is less than half as large.
- **Docker images of SAM3 and the model server** share one copy of PyTorch and take 7.5 GB of disk together instead of 15.9 GB. An update of any other package writes 0.6 GB again instead of 7.9 GB, and builds about six times faster. SAM3 moved from PyTorch 2.10 to 2.11, which the model server already used. `make docker-clean` removes the images that a rebuild replaced.

### Fixed

- **Images with 16 bits for each pixel** now have thumbnails, and their crops and quality scores no longer come from an all-white picture.
- **Exports, timeline:** what changed between two exports is no longer the wrong way round. Images and tags that were added were shown as removed.
- **Profile:** changing your password works. It always ended in a server error, whatever you typed.
- **Explore:** "Add tags" for selected images opens again in projects whose tags are in groups. The page stopped working instead.
- **Export, tags as classes:** the file holds the classes you chose, from a tag category or your own. It used to ignore the choice and take the labels of whole images. The API refuses a request that says how to choose but not which category or classes. An image with several classes gets the first by name, and the preview says how many there are.
- **Export, one folder per class** has a folder for every class in each split that has images, and always holds the images. `manifest.csv` says where each image is. It had no classes in it before.
- **Export:** an image in tasks with different splits always goes to the same one: test before val, val before train. It could change from one export to the next. The preview says how many there are and counts each image once.
- **Export:** outlines exported as YOLO detection get the box around them. The label files were empty before.
- **Image quality:** a near-duplicate is found among all measured images of the project, where only images measured together were compared. This holds for images measured from now on.
- **Export:** COCO files hold the attributes of every annotation, under `attributes`. They were left out without a word. YOLO files have no place for them.
- **Annotation page:** what you type in Edit Attributes goes into the field right away. It used to go to the page, where it could change labels, draw a box or show another image.
- **Annotation page:** Delete in the menu of an annotation deletes that annotation. It deleted the selected one, which could be another.
- **Annotation page:** Auto-Detect works with a model whose classes nobody filled in. It stopped the page before.
- **Text prompt on many images:** an image with nothing to find no longer counts as failed, shapes that were there already are not reported as new, and the list of images shows their pictures.
- **Explore:** Shift and a click selects all images up to the one you clicked again, instead of the text between them.
- **Explore, large view:** when the next images cannot be loaded, the page no longer asks for them without end.
- **Quality:** shapes you corrected on the annotation page are shown as they are now when you come back.
- **Quality:** when reviewers disagree evenly, sending the same verdict again could change the combined result. It no longer does.
- **Quality:** the reason of a reviewer who was outvoted is no longer shown as the reason for the result.
- **Your own segmentation models:** an object too small for an outline no longer gives its label and confidence to the next object.
- **Your own models for turned boxes (OBB)** return what they find, as outlines with the angle. They always returned nothing.
- **Returned jobs** can be handed in again. When the person who has the job opens it, it is in progress and "Mark as done" is back. The reviewer's reason stays until the job is accepted. A maintainer had to reopen the job first.
- **Tags without a category** add up on an image, also in projects made since January 2026. There, a new one replaced the one before. Tags that were replaced do not come back. Run the database migration, which corrects these projects.
- **Tagging many images** with two tags of the same category leaves the last one on them. It left both. Images that already have two keep them until you tag them again.
- **API, removing tags from many images:** the answer has the number under `tags_removed`. It was under `tags_added`, which is now 0 there.
- **Quality:** when reviewers name different labels for a shape, it gets the one named most often, and only votes for the verdict that won count. When they disagree evenly, the shape keeps its label. Before, any one of them could decide it, even one who was outvoted.
- **AI suggestions:** Undo for a whole job leaves out suggestions that somebody else decided about in the meantime. It used to delete the labels they had accepted.
- **Files:** uploads that are not pictures are refused, each with the reason. Only the ending of the name was checked before.
- **Annotation page without a job:** a picture or label added while the page is still loading is listed once. It could appear twice, and "Next image" then stayed on the first picture.
- **Restarting:** `make docker-restart service=frontend` and `make frontend-clear-cache` work again instead of ending in "no such service", and `make docker-restart` restarts the web app and the MCP server too.

### Upgrading

1. Back up the database.
2. Stop the stack with `make docker-down` and build the new images with `make docker-build`. Restarting is not enough: the old image of the web app has no Bun.
3. Run the migrations before the new version starts: `docker compose -f docker/docker-compose.yml run --rm api-core sh -c 'cd src && uv run alembic upgrade head'`, with a second `-f docker/docker-compose.override.yml` if you have one. With `API_CORE_DEBUG` on, the API creates new tables by itself when it starts, and the migration then stops at a table that already exists.
4. Start it with `make docker-up`.

Also check these if they apply to you:

- **Scripts that call the SAM3 server** have to send an access token. You create one under Profile.
- **SAM3 without Docker:** set `CORE_API_URL` in `apps/api-inference/.env` to the address of api-core, such as `http://localhost:8001`.
- **Scripts that remove tags from many images** find the number under `tags_removed` in the answer.
- **The web app from source** needs Bun 1.5 or newer.
- Run `make docker-rebuild-service service=backend` and the same with `service=model-server` to get the smaller images. `make docker-clean` does not know the images they replace, as those were built before it: find them with `docker images --filter dangling=true` and remove them by hand.

## [0.1.0] - 2026-12-24

The first numbered version. It covers everything since the project started in November 2025. If you already run an earlier copy, read "Upgrading from an earlier copy" first.

### Added

- **Annotation canvas:** rectangles and polygons, selecting and moving several shapes at once, label attributes, undo and redo, keyboard shortcuts, and saving in the background.
- **SAM3 tools:** text prompts, box prompts, batch runs, and Magic Select, which segments the object you click.
- **Your own models (BYOM):** register detection, segmentation and classification models by address, with health checks and a mapping from the model's classes to your labels.
- **YOLO files:** upload a `.pt` file and use it straight away through the built-in model server.
- **Vision LLMs:** register any model that speaks the OpenAI chat completions format, such as GPT, Gemini or Claude, directly, through OpenRouter, or self-hosted behind vLLM or Ollama. They tag images and draw boxes around objects you name. ([#23](https://github.com/agfianf/annotate-anu/pull/23))
- **Moondream:** tagging, Detect, Segment and OCR.
- **Projects, tasks and jobs:** members and roles, assignment, approvals, train/val/test splits, and a project history.
- **Explore:** a gallery with filters for tags, attributes, labels, confidence and image quality, bulk tagging, saved views and statistics panels.
- **Quality control:** review whole images or a grid of crops per class, combine the votes of several reviewers, and get a list of images that need work. ([#10](https://github.com/agfianf/annotate-anu/pull/10))
- **Exports:** COCO JSON, YOLO detection and segmentation, a CSV manifest and image folders, with a history of earlier exports.
- **S3 and MinIO connections**, to publish the results of a review to a bucket. ([#10](https://github.com/agfianf/annotate-anu/pull/10))
- **Landing page** with a working canvas and gallery to try. ([#24](https://github.com/agfianf/annotate-anu/pull/24))
- **Crystal logo** that turns by itself on the sign-in and register pages. ([#28](https://github.com/agfianf/annotate-anu/pull/28), [#30](https://github.com/agfianf/annotate-anu/pull/30))
- **Version number** in the sidebar, on the landing page and in the README, and this changelog.
- **MIT licence.** ([#8](https://github.com/agfianf/annotate-anu/pull/8))

### Changed

- The theme is white, ink and blue instead of emerald. In buttons, links and menus green is gone; it still marks good results and some data colours. Tags keep the colour they were saved with. ([#29](https://github.com/agfianf/annotate-anu/pull/29))
- Large data is much faster: a job whose image has 2,000 shapes opens in 0.34 s instead of 1.9 s, and exporting 2,000 images with files takes 2.5 s instead of 87 s. ([#19](https://github.com/agfianf/annotate-anu/pull/19))
- Setting up a project with labels takes 2 clicks instead of 7, a task from new images 3 instead of 8, and an export 3 instead of 8. ([#19](https://github.com/agfianf/annotate-anu/pull/19))
- Approved jobs are closed to annotators until a maintainer returns them. ([#19](https://github.com/agfianf/annotate-anu/pull/19))
- Reviews follow project membership, so a reviewer who is not a member has to be added. ([#19](https://github.com/agfianf/annotate-anu/pull/19))
- The Explore gallery works with the keyboard and with screen readers. ([#18](https://github.com/agfianf/annotate-anu/pull/18))

### Fixed

- Edits made while a save is running are no longer lost or doubled. ([#17](https://github.com/agfianf/annotate-anu/pull/17))
- The gallery, the statistics and an export of the same view now cover the same images. ([#18](https://github.com/agfianf/annotate-anu/pull/18))
- Box exports include the boxes of outlines, which they used to skip. ([#19](https://github.com/agfianf/annotate-anu/pull/19))
- Newly added photos that are stored on their side are measured, shown and exported upright. ([#19](https://github.com/agfianf/annotate-anu/pull/19))
- Registered Moondream models work, and are no longer shown as not answering. ([#26](https://github.com/agfianf/annotate-anu/pull/26), [#27](https://github.com/agfianf/annotate-anu/pull/27))

### Security

- The model server can only be reached through the signed-in API. Before, anyone on the network could upload a `.pt` file, which can run code. ([#15](https://github.com/agfianf/annotate-anu/pull/15))
- Images, annotations, review crops and storage connections check who is asking. ([#15](https://github.com/agfianf/annotate-anu/pull/15), [#17](https://github.com/agfianf/annotate-anu/pull/17))
- Only admins can add, change or delete registered models and `.pt` files. ([#21](https://github.com/agfianf/annotate-anu/pull/21), [#22](https://github.com/agfianf/annotate-anu/pull/22))
- Members limited to some tasks or jobs can no longer change the labels, tags and attributes of the whole project. ([#21](https://github.com/agfianf/annotate-anu/pull/21), [#22](https://github.com/agfianf/annotate-anu/pull/22))
- Requests that are too large are refused before they are stored: 1 MB without a sign-in, 512 MB with one. `MAX_REQUEST_SIZE_MB` changes the second limit. ([#22](https://github.com/agfianf/annotate-anu/pull/22))
- Model tokens and password hashes stay out of the api-core log. If you registered a model while `API_CORE_DEBUG` was on, older logs can still contain its token. ([#25](https://github.com/agfianf/annotate-anu/pull/25))

### Upgrading from an earlier copy

1. Back up the database.
2. Rebuild the images with `make docker-rebuild`.
3. Run the migrations from `apps/api-core/src` in the api-core container: `uv run alembic upgrade head`.
4. Repeat box exports that should contain outlines.

Also check these if they apply to you:

- **Ports:** the Docker stack uses 18710 (SAM3), 18711 (API) and 18712 (web) instead of 8000, 8001 and 5173. ([#11](https://github.com/agfianf/annotate-anu/pull/11))
- **Compose file:** `docker-compose.dev.yml` is now `docker-compose.yml`, and settings for one machine go in `docker-compose.override.yml`. ([#14](https://github.com/agfianf/annotate-anu/pull/14))
- **Database port:** Postgres is published on `127.0.0.1` only. Use an SSH tunnel to reach it from another machine. ([#21](https://github.com/agfianf/annotate-anu/pull/21))
- **Moondream routes:** `/moondream/*` moved to `/api/v1/moondream/*` and take a `model_id` instead of `base_url` and `api_key`. ([#26](https://github.com/agfianf/annotate-anu/pull/26))
- **Scripts that register models** need an admin's token. ([#22](https://github.com/agfianf/annotate-anu/pull/22))
- **Model address:** changing the address of a registered model through the API removes its stored token, unless the request brings a new one. ([#19](https://github.com/agfianf/annotate-anu/pull/19))
- **Custom YOLO classes:** `.pt` files with custom classes are refused. `ULTRALYTICS_SAFE_LOAD=0` on the model server allows them. ([#19](https://github.com/agfianf/annotate-anu/pull/19))

[Unreleased]: https://github.com/agfianf/annotate-anu/compare/v0.15.0...HEAD
[0.15.0]: https://github.com/agfianf/annotate-anu/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/agfianf/annotate-anu/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/agfianf/annotate-anu/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/agfianf/annotate-anu/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/agfianf/annotate-anu/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/agfianf/annotate-anu/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/agfianf/annotate-anu/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/agfianf/annotate-anu/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/agfianf/annotate-anu/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/agfianf/annotate-anu/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/agfianf/annotate-anu/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/agfianf/annotate-anu/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/agfianf/annotate-anu/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/agfianf/annotate-anu/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/agfianf/annotate-anu/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/agfianf/annotate-anu/releases/tag/v0.1.0
