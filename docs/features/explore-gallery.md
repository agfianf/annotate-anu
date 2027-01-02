# Explore Gallery and Filters

The Explore view is a virtualized image gallery with filtering, selection, a review mode, bulk tagging, charts, and a large view. Use it to review a project's image pool, tag images, and start exports.

**How to read this document.** "Current behaviour" describes what the code in this repository does today. "Planned" describes work that is proposed but not implemented, and is written in the future tense. Nothing outside the Planned section describes a capability that does not exist. The sections on the grid, selecting, the review and the large view were rewritten on 2027-01-01. The other statements were checked against the source on 2026-09-12, after an independent review of the gallery work found 18 defects and a fix round closed them; the research log they came from is [`.claude/plans/image-gallery-improvements.md`](../../.claude/plans/image-gallery-improvements.md).

**Performance figures** are under [Measurements](#measurements). The bulk-tag throughput under Selection and bulk actions sizes a request ceiling and is not a gallery benchmark.

> **Changed on 2026-09-12: the Annotated filter now counts more images.** "Annotated" used to mean *has a detection or a segmentation*. It now means *has an annotation of any kind* — a classification tag, a detection, a segmentation, or a keypoint. If you run a classification or pose project, its images will move from Unannotated to Annotated, and the analytics coverage tiles will move with them. Nothing was re-annotated; the filter was asking the wrong question and now asks the right one. See [Annotated and unannotated](#annotated-and-unannotated).

---

## Overview

| Concern | Source |
| --- | --- |
| Container, selection, export wiring, viewer state | `apps/web/src/components/ProjectExploreTab.tsx` |
| Image dialog | `apps/web/src/components/explore/ImageDetailDialog.tsx` |
| Grid and row virtualization | `apps/web/src/components/explore/VirtualizedImageGrid.tsx` |
| Tile | `apps/web/src/components/explore/ImageTile.tsx` |
| Shapes on a picture | `apps/web/src/components/explore/AnnotationOverlay.tsx`, `apps/web/src/lib/drawn-shapes.ts` |
| Large view: picture, zoom, strip of images | `apps/web/src/components/explore/large/` |
| Selection and drag | `apps/web/src/components/explore/gallery/useImageSelection.ts`, `apps/web/src/hooks/useTileDrag.ts` |
| Review | `apps/web/src/components/explore/gallery/useReview.ts`, `apps/web/src/lib/verdict-queue.ts` |
| Thumbnails in packs | `apps/web/src/lib/thumbnail-pack.ts` |
| Single objects | `apps/web/src/components/explore/objects/`, `apps/web/src/lib/object-crops.ts`, `apps/api-core/src/app/services/object_crop.py` |
| Toolbar, chips, counts, density | `apps/web/src/components/explore/toolbar/` |
| Sidebar | `apps/web/src/components/explore/sidebar/unified/UnifiedExploreSidebar.tsx` |
| Canonical filter contract (client) | `apps/web/src/lib/explore-filter-contract.ts` |
| Saved views and URL state | `apps/web/src/hooks/useExploreUrlSync.ts` |
| Gallery query | `apps/web/src/hooks/useInfiniteExploreImages.ts` |
| Canonical filter contract (server) | `apps/api-core/src/app/schemas/image_filters.py` |
| Filtered SQL | `apps/api-core/src/app/repositories/project_image.py` |

Entry point: Project → Explore tab.

## Layout

- Top toolbar: search, task/job filters, filter chips, count readout, selection actions, density, export.
- Sidebar on the left: labels, tags and categories, files, attribute filters, and visibility controls. Width, height, file size, format and channels are in Analytics on the right.
- Gallery: justified rows of thumbnails in a virtualized scroller.
- Panels: analytics and insights via `AnalyticsPanelContainer`.

---

# Current behaviour

## Browsing the grid

Images are laid out in justified rows and the rows are virtualized, so only rows near the viewport are mounted. Pages load as you scroll.

The density control has five stops — XS, S, M, L, XL — with target row heights of 80, 120, 200, 300, and 400 CSS px (`toolbar/GridSlider.tsx`). The slider is operable with the keyboard and exposes ARIA value attributes; dragging uses Pointer Events, so it works with touch and pen as well as a mouse.

Each tile picks its thumbnail tier from the size it is actually rendered at. The server offers 256, 512, and 1,024 px tiers; the tile chooses the smallest tier that covers its rendered CSS bounds at the device pixel ratio, capped at 2× (`lib/thumbnail-tier.ts`). Thumbnails are fetched as authenticated blobs, not through `srcset` — the request carries a bearer token, which a native responsive-image attribute cannot do. Those asked for in one moment come together, up to 24 in one answer of `GET /api/v1/share/thumbnails`; one that is missing there is asked for alone, which also says what is wrong with it.

Pagination feedback is local to the bottom of the grid: the sentinel row reserves the height of one incoming row and shows skeleton placeholders while the next page is in flight, honouring the reduced-motion helpers. Loading another page does not blur or cover the images already on screen.

### Failures and retry

Three failure states are distinct:

- **The first page failed.** The gallery shows an error with a Retry control that refetches the query.
- **A later page failed.** Every loaded row and the current selection are kept. The sentinel row shows a message and a "Retry loading more" button, and the grid stops auto-requesting further pages until you retry, so it does not spin against a failing endpoint.
- **One thumbnail failed.** That tile shows a placeholder and its own retry control, which gives that single image a fresh cache key and a fresh fetch without touching the rest of the gallery. The tile distinguishes a missing image, an expired session, and a transient failure.

## Keyboard and pointer access

**A click has two halves.** The upper half of a tile selects the image, the lower half opens it. A press on the upper half begins a drag: every image from the first to the last one touched is selected, or deselected when the first one was selected, and the grid scrolls while the pointer is near its edge. Escape during a drag goes back to the selection before it. On touch a drag scrolls as usual, so there only taps count. The Files page uses the same code (`hooks/useTileDrag.ts`).

For the keyboard and for screen readers each tile has two controls, which fill the two halves: a checkbox (`Select {filename}`) and a button (`Open {filename}`).

The buttons that take a tag off appear when the pointer is over the tile, so they can appear where a click is about to land. They take no click in the first half second (`.arms-late` in `index.css`).

The grid keeps one roving tab stop. Arrow keys move between images across rows, `Home` and `End` jump to the first and last loaded image, and the tab stop stays on the same image when virtualized rows mount and unmount. Tag controls inside a tile stop propagation, so removing a tag neither selects nor opens the image.

**Target size.** Tile actions and the toolbar's chip dismiss controls are sized to a minimum hit area of 24 × 24 CSS px, which is [WCAG 2.2 SC 2.5.8 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html). They do **not** meet SC 2.5.5 Target Size (Enhanced), which asks for 44 × 44 CSS px. Do not describe these controls as meeting the enhanced criterion.

**Grid semantics.** The gallery container is `role="group"` with an accessible name, **not** `role="grid"`. The full [WAI-ARIA layout grid](https://www.w3.org/WAI/ARIA/apg/patterns/grid/) keyboard and focus contract was deliberately not implemented, and the role must not be changed to `grid` without implementing it.

## The three counts

The toolbar never conflates these, and neither should any UI copy or ticket:

| Name | Meaning |
| --- | --- |
| **loaded** | Images currently materialised in the browser — the pages fetched so far. |
| **matching** | The server's reported total for the current filters. |
| **project total** | Every image in the project pool, ignoring filters. |

The readout renders as `100 loaded · 350 matching` while more images match than have been loaded, and as `350 matching` once every matching image is loaded. A full sentence is available on `title` and `aria-label` in every case. When a genuine project total is supplied the readout adds `· 1,000 in project`.

**Project total is not currently displayed.** `ProjectExploreTab.tsx` has no unfiltered project image count to pass, so the toolbar omits the third count rather than substituting a filtered number for it. The readout degrades honestly; it does not guess. This is worth stating plainly because it was briefly wrong in the other direction: the filtered total was passed as the project total, which made the three-count branch unreachable and put the word "project" on a filtered number everywhere else. `projectTotal` is the only source of "in project" and must never be derived from `matchingCount`, `totalCount`, or `images.length`.

While a filter change is committed but unresolved, the toolbar shows a "Results pending" badge, greys the count readout, and disables the selection actions — so a bulk action can never be applied to a set other than the one on its label. A background refresh that does not change the matching set shows a neutral "Refreshing" badge and leaves the counts standing. The pending signal is derived from a filter-identity change that has not yet resolved, not from "a request is in flight", because next-page fetches are in flight too.

## Filters

### One contract, four consumers

There is a single definition of which images a filter set selects, and the gallery, the export snapshot, the saved-view URL, and the charts all use it.

On the client that is `ImageFilterContract` in `apps/web/src/lib/explore-filter-contract.ts`: membership fields only, with paging (`page`, `page_size`) and display-only fields (`include_annotations`, `include_bboxes`, `include_polygons`) deliberately outside it, because changing them must never change which images match. The field list is typed as an exhaustive map, so a field added to the gallery query fails to compile until it is added to the contract.

On the server that is `ImageFilterParams` in `apps/api-core/src/app/schemas/image_filters.py`, resolved by `ProjectImageRepository.build_filtered_query` and `filtered_image_ids_subquery`. Export and the charts resolve their images through the same builder, which is what makes the gallery, the export preview, and the exported artifact agree.

### Membership filters

These change which images match, and therefore the counts, the charts, and the export scope.

- **Tags and categories** — tri-state per tag (include, exclude, idle), with an AND/OR match mode for the include set and for the exclude set. Exclusion is applied before inclusion. Category-level toggles apply to every tag in the category.
- **Task and job** — task IDs, job ID, and annotated/unannotated. A job ID overrides task IDs. See [Annotated and unannotated](#annotated-and-unannotated) below; this filter changed meaning on 2026-09-12.
- **Labels** — images with a box or an outline of any of the chosen labels, each optionally within a confidence range (`labels`, one entry per label: `<label id>` or `<label id>:<lowest>:<highest>` from 0 to 1). Shapes are looked for in the chosen job or tasks. A shape without a confidence was drawn by a person and counts as 1. It narrows which images match and are exported, not which of their shapes an export writes.
- **Search** — matches on filename.
- **File path** — a path pattern and a directory selection from the file tree.
- **Image UIDs** — a list of shared-image IDs, for targeted review. This is also how "export only my selection" is expressed.
- **Dimensions** — width, height, longer side, aspect ratio, and file size ranges. The longer side (`longer_side_min` / `longer_side_max`) is the larger of width and height; the size chart counts by it and its bars set it. Like the chart, it leaves out images whose width or height is unknown. The aspect ratio is width divided by height, rounded to three decimals. Filter and chart compare it with one expression (`aspect_ratio_within()` in `repositories/project_image.py`), because the column `shared_images.aspect_ratio` was filled by a migration only and is empty for images registered since.
- **Annotation counts** — object count, bbox count, and polygon count ranges, each with its own minimum and maximum.
- **Boxes and polygons** — `box_size`, `box_ratio`, `box_width`, `box_height`, `polygon_size`, `polygon_points`, `polygon_fill` as ranges, and `box_region` and `polygon_region` as `<left>,<top>,<right>,<bottom>`, cells of a grid of 32 × 24 over the image with both ends included. One and the same box has to meet all filters for boxes, its label and confidence included, and one and the same polygon all filters for polygons. With both kinds, an image needs such a box and such a polygon. `labels_together` asks for an object of each of the given labels, whichever objects these are. The rules are in `repositories/shape_filters.py`.
- **Quality metrics** — quality, sharpness, laplacian (the uncut sharpness), colorfulness, warmth (red minus blue), brightness, contrast, uniqueness ranges, RGB channel ranges, and quality issues. Any quality or RGB or issues constraint implicitly requires the image's quality metrics to have status `completed`.

### Annotated and unannotated

**An image is annotated when it has a row in any of `image_tags`, `detections`, `segmentations`, or `keypoints`.** That is the same set of four tables the backend uses to maintain the `images.is_annotated` column (`AnnotationWriteRepository.TABLES`), and the filter reads those tables directly rather than the cached column, so it is also correct for rows whose column has not been refreshed yet. The predicate is built by iterating that mapping, not by naming tables, so a fifth annotation kind reaches the filter the moment it reaches the column.

**This changed on 2026-09-12 and moves numbers you may have written down.** The canonical filter previously counted only detections and segmentations. That was a defect with a severe consequence — a classification or pose export resolved **zero** images — and fixing it also changes what the gallery shows: a classification project that displayed zero annotated images now shows every tagged image under Annotated, and its Unannotated count falls by the same amount. The analytics coverage panels and any export whose stored filter snapshot carries `is_annotated` move together with the gallery. If someone reports that their annotated count "jumped" on this date, this is why, and the new number is the correct one.

`is_annotated` must keep meaning "any kind". Export snapshots are stored as JSONB and replayed when an export runs, so redefining the field would silently change the membership of exports created long ago. If a per-kind question is ever needed — "which images have a box but no mask" — it has to be a new, additive field that composes with `is_annotated`, never a reinterpretation of it.

One related question is deliberately answered separately. The export preview's "no annotations" warning *is* per-kind: it maps the export's own mode to one annotation kind and counts against that table alone, so a classification export warns about images lacking an image tag and a detection export about images lacking a detection. That is a statement about the export, not about which images the filter selected.

### Chips, removal, and Clear All

Every active constraint renders its own chip, and removing a chip clears only that constraint — removing a Brightness chip leaves Sharpness in place. The job filter has its own chip, including when it was applied from a chart, and RGB constraints applied from a chart are visible as chips rather than staying invisible.

Clear All resets every chip key, the job filter included.

**Removing a range clears it; it does not widen it.** Dismissing a width, height, aspect-ratio or file-size chip sets that constraint to nothing at all, and so does the Reset control on the sidebar's width, height and file-size sliders. Neither resets the range to the field's full-range end stops. The difference is not cosmetic: a widened range is still a range, and a sentinel `width_min` / `width_max` pair travels into the gallery query, the sidebar request, the saved-view URL and the export snapshot exactly like any other constraint, so images outside the sentinel stay excluded from an export the user believes has no size filter on it. If you add a new range filter, give it a clear action rather than a widen-to-bounds action.

One deliberate exception: the file-path pattern and the directory selection render as two chips but share one removal key, so they clear together.

### Ordering

Every paged or ordered image query orders by `(filename ASC, id ASC)`. Filename alone is not unique across directories, so filename-only ordering could repeat or skip images across page boundaries.

### Sidebar facets: what the numbers describe

The rule is decided once and applied everywhere, because a facet that answers a different question from the gallery beside it is worse than no facet.

**Categorical facets count current results.** Tags, labels, attributes, and the size-bucket distribution all count matching images *after* every active filter, including a filter on the facet's own field, so their numbers reconcile with the toolbar's matching count. Every tag the project defines stays in the list even when nothing in the results carries it — it shows zero rather than disappearing, so you can still add it as a filter.

**A numeric range facet is computed with its own constraint removed.** The width, height, and file-size panels report `min_value` / `max_value` that are the slider's *track*, not a count. A track derived from the field's own filter collapses onto the selection: drag width to 800–1200 and the track becomes 800–1200, after which the range can only ever be narrowed and there is no way back short of Clear All. Stripping that one field's own bounds keeps the track at the range of everything else that matches, which is what lets a slider widen again. This is a client-side decision (`useSidebarFacet` in `useExploreFilters.ts` sends the same contract minus two fields); the endpoint takes an arbitrary contract and does not need to know. When the field carries no constraint the stripped contract is identical to the gallery's and the query cache serves both from one entry, so the extra request exists only while that slider is actually constrained.

The filtered set reaches every aggregate as an unexecuted `SELECT`, never as a list of IDs. A search matching 150,000 images must not put 150,000 UUIDs into Python and back out as bound parameters on every keystroke.

## Annotation display options

These are **display filters**. They decide which shapes are painted on an image that already matched the query. They never change which images match, what the counts report, or what an export contains.

- **Labels drawn and lowest confidence drawn** — hide the shapes of a label, or all shapes below a confidence. Both sit under the panel's Display heading, apart from the label filter above. The same predicate is passed to the gallery thumbnails and to the image viewer, so an image looks the same in both.
- **Annotations with no confidence are always shown.** Manual annotations carry no confidence and must not disappear behind a minimum confidence.
- **Overlay toggles** — bounding boxes, polygons and labels, in the panel.
- **Highlight** — darkens everything outside the shapes. Its button is in the toolbar and in the large view (`H`), and the arrow beside it has the same five levels as the annotation page. Choosing one switches it on. Switching it on shows hidden shapes again, since without any the whole image would be dark.
- Overlay visibility is part of the gallery request. When overlays are off the client asks the server not to send geometry; counts are returned either way, so the count badges keep working. Toggling an overlay never discards loaded pages — see Requests and caching.

### Preview truncation

The gallery endpoint caps the geometry it previews per image — by default 100 bounding boxes and 50 polygons. When a cap is reached the response sets `bboxes_truncated` / `polygons_truncated`.

With a filter about objects every shape says with `is_match` whether it met the filter, and `match_count` has the exact number. Matches come first and past the caps, up to `MAX_MATCHES_DRAWN` in `repositories/annotation.py` (200 boxes and 100 polygons an image). A higher number makes a filtered page heavier, which people far from the server wait for.

**These flags mean "the per-image cap was reached". They are not an overflow count**, and no exact overflow count is derivable: the bbox preview mixes detection boxes with the bounding boxes of segmentations. UI copy must say "preview limited to the first 100 boxes" and must never say "showing 100 of 812". `detection_count` and `segmentation_count` are exact regardless.

## Selection and bulk actions

Two selection scopes exist and are labelled differently:

- **Select loaded (N)** selects the images materialised in the browser. When everything loaded is already selected the button becomes Clear selection.
- **Select all N matching** appears only when more images match than are loaded. It selects by filter scope, not by ID list, and individual images can be excluded from it afterwards.

Shift-click extends a selection over a range, resolved through stable image IDs rather than positions.

### The membership rule: resolved at action time

An all-matching selection is **not** a frozen list. The server runs the filter when the request arrives. Images that started matching between the click and the request landing are included; images that stopped matching are not. The UI states this rule, and any new copy must state the same rule rather than implying the set was fixed when the user pressed the button.

The bulk-tag confirmation dialog previews the scope, and the preview resolves the scope a second time when the operation runs. The preview is therefore an estimate, not a reservation, and is labelled as one.

Server limits, both enforced before anything is written:

- A scope resolving to more than **50,000 images** is rejected, and so is a scope that matches nothing.
- A request whose work exceeds **200,000 (image, tag) pairs** is rejected (`MAX_BULK_TAG_PAIRS`). Pairs, not images, are what decide whether a request finishes: 10,000 images × 40 tags is 400,000 writes. The two ceilings are independent and a request over either is refused.

The UI shows the server's message rather than a generic failure, so an operator gets told which ceiling they hit and that narrowing the filters or applying fewer tags at a time is the way through.

The write itself is set-based: the scope is frozen once as a statement, then one DELETE removes displaced links and one `INSERT ... SELECT ... ON CONFLICT` runs per tag. It is not a per-pair loop, and it must not become one again — the loop it replaced ran at 844 (image, tag) pairs per second against this project's Postgres on a 10,100-image test pool, where the set-based write runs at 18,648, which is what makes the 200,000-pair ceiling a request of roughly eleven seconds rather than roughly 49 minutes inside one transaction holding locks on `shared_image_tags` throughout. **That measurement sizes this ceiling and nothing else.** It is not a gallery performance figure and does not imply one exists.

Bulk tag and untag accept either an explicit list of image IDs or a filter scope with exclusions.

## Review

A review gives every image of the project a verdict: *Good* or *Needs a fix*. The verdict belongs to the image in this project, not to a job, and it is not an annotation. It is stored on `project_images` with who gave it and when, and everybody in the project sees it.

- **In the grid**, *Review* changes what the upper half does: it marks the image as *Needs a fix* instead of selecting it, and a drag marks many. *Approve the other N* then gives *Good* to those that were seen and not marked. Seen means that the middle of the row stayed on the screen for a moment; images that were only loaded, or scrolled past quickly, do not count.
- **In the large view**, `1` is *Good* and `2` is *Needs a fix*, and the next image follows. The same key again takes the verdict back.
- `Z` takes back the last step, in both.
- A selection can get a verdict outside of a review too, also when it is *all matching* images.

Verdicts are sent one request at a time and the last word about an image wins (`lib/verdict-queue.ts`). One that cannot be saved is taken back on the screen, with a message.

The filter `review` (`good`, `needs_fix`, `unreviewed`) belongs to the filter contract, so saved links, exports and charts know it. `mode=review` in the address opens the page in a review. `PUT /api/v1/projects/{id}/images/review` takes the same two scopes as bulk tags: a list of images or a filter with exclusions.

## Objects

*Objects* (`show=objects` in the address, key `O`) shows every box and polygon as a tile of its own instead of the images. It is not there during a review and while images are chosen for a version, which are about whole images.

- **What is listed.** The objects on the images that the gallery finds with the same filters. Filters about objects narrow the list too: with labels, only objects of these labels; with a filter about boxes, no polygons, and the other way round. A mask that was saved without an outline is left out, because nothing says where it is. The order is that of the gallery, and then the id of the object, which no edit changes.
- **Black or original** (key `H`). A picture is a JPEG with 8 % around the object. The browser cuts away what is outside of the outline with `clip-path`, so the switch needs no request. A tile has the shape of what is seen in it (`tileRatioOf` in `lib/object-crops.ts`): of the object on black, and of the whole picture otherwise. The rows are those of the image gallery (`lib/justified-layout.ts`). Inside a box, the background stays.
- **When pictures are made.** When somebody looks at them, or ahead of time by the worker once a job is completed. An edit makes none. The name of the file follows from the photo and the place of the box: after a move, a new picture is cut at the next look, and a change of the label or of the outline inside the same box needs none.
- **What it costs.** A photo is opened once for all its objects on the way, at most 6 at the same time in api-core and 2 in the worker. The files are in `SHARE_THUMBNAIL_CACHE_DIR/objects`, 320 px at most. Those that nobody looked at for 30 days are deleted, once a day at most. Without a worker everything still works, only the first look takes longer.
- **Who may see them.** The pictures come from a route with a sign-in, which looks up each object in the project and takes the box and the file from the database. An object of another project, a deleted one and one that was moved since all get the same empty answer.
- **Charts.** With charts open, *Objects* brings the board *Objects* to the front, and *Images* the board of before (`followGallery` in `components/analytics/panel-tabs.ts`). A board that somebody chose in the meantime stays, and where no chart is open, none opens.
- **Large view.** A click opens the image with the object marked. The arrows step through the objects. Coming back from *Annotate*, the grid stands where it was.

## Sets

A set is a list of job images out of any tasks and jobs of one project, to annotate them together at `/annotation?setId=p<project>-<id>`. The server keeps it for everybody in the project, so its address can be sent to a colleague. A project can have 200, with those in the archive and 2,000 images each, unless a maintainer chose another number.

- **Who may do what.** Every member sees the sets, except one whose access is limited to some tasks or jobs, who cannot use Explore either. Annotators and above make sets and add to them. Who made a set or a maintainer finishes, archives and deletes it. What somebody may annotate follows from the job of each image, as everywhere.
- **What is in it.** `POST /api/v1/projects/{id}/sets` takes a filter with exclusions, chosen objects, or job images, and keeps what it finds. `POST …/sets/resolve` finds the same and keeps nothing. Images that are in no job cannot be annotated and are counted in `skipped.without_job`. A picture that is in two jobs is there twice.
- **It is settled when it is made.** An image that no longer meets the filter after a fix would otherwise vanish while somebody works on it.
- **Saving.** There is no endpoint that writes to several jobs. `SaverGroup` (`lib/saver-group.ts`) gives each edit to the saver of its job, so the rules of `POST /jobs/{id}/annotations/sync` hold, and a job that fails keeps its edits and holds up no other. `can_edit` only tells the page what the server would refuse.
- **A tab of its own.** Explore opens it with `window.open` under a name made from its id (`lib/set-tab.ts`), so *Open set* goes to that tab instead of loading a second one. Where the browser blocks it, the set opens in the same tab. Saves are told to the other tabs over a `BroadcastChannel` (`lib/other-tabs.ts`), and Explore reads again when somebody looks at it.
- **How long it lasts.** As long as somebody uses it. One that nobody opened or added to for 14 days counts as archived; `used_at` alone says so, and no job has to run for it. In the archive it stays until somebody deletes it, and brought back it has 14 days again. Looking at an archived set does not bring it back.
- **How many there can be.** The list shows how much of the limit is used as a circle of ticks, which turns amber from 80% and red when it is full. Then nobody can make a set until some are deleted. Every set that somebody may delete has a checkbox, and so has the head of the open ones and of the archive: their own sets, or any as a maintainer. What is chosen is archived one after the other, because `PATCH` takes one set, and deleted together, all or none. *Delete whole archive* asks once for all of it; for somebody who may delete only a part it is *Delete all of yours*. The list with all this is `components/sets/SetList.tsx`, which knows nothing of the menu around it; `useSets` has what it needs. A maintainer changes the limit in the same list, from 1 to 1,000 (`image_set_limits`). The list has no pages and is asked for every minute, so it grows with the number of sets: on a fast connection 200 sets took 16 ms and 78 kB (7 kB compressed), and 1,000 took 41 ms and 389 kB (33 kB compressed). The field warns above 200, and below the number there is.
- **Adding to it.** A set is the union of its additions (`image_set_additions`), and the one it was made with is the first. So two people who add at once lose nothing, and *Undo* deletes one addition: images that another one asked for too stay. *Add to set* goes to the newest set of the person, or to another one behind the arrow. The bar then says what was added (`gallery/SetReport.tsx`) and goes to the first new image. An open page of that set asks for `changed_at` every minute, when somebody comes back to it, and when another tab changed a set. It loads again by itself while nobody looks at it, and otherwise says that the images are others.
- **How far somebody is.** The server counts for each person which images they had on the screen (`image_set_opened`). *Finish set* asks with the numbers of the person who presses it.
- **Two people on one image.** Each save carries only the shapes that somebody changed, so changes of two people to different shapes are both kept. When both change the same shape, the last save counts, and neither is told. A shape that one deletes while the other changes it comes back. Nobody sees the changes of the other until the image is loaded again. This is the same for two people in one job.
- **What is deleted elsewhere** leaves the set by itself: images with their job or task, and the page says how many are missing.
- **Sets of versions 0.9.0 and 0.10.0** were in `localStorage` of one browser. The list offers to move them to the project or to delete them (`lib/browser-sets.ts`).
- **Finishing.** *Finish set* saves, gives the verdict `good` to the images that were opened if that is ticked (`PUT /projects/{id}/images/review`), and puts the list into the archive for everybody. A picture that is in two jobs gets the verdict only when both were opened. The choice is remembered, but the question is always asked. No job changes its status.
- **What is about a whole job is not there:** handing in, accepting, returning, deleting all, import and export.

## The image dialog

The large view fills the window. It is a real modal dialog (`explore/ImageDetailDialog.tsx`) implementing the [WAI-ARIA modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) directly:

- `role="dialog"`, `aria-modal`, and a named title.
- It renders through a portal, and the application root is marked `inert` and `aria-hidden` while it is open — which is what actually keeps pointer input and a screen reader's virtual cursor out of the gallery behind it. Portals opened after the dialog, such as the tag picker's dropdown, stay interactive.
- **The focus trap spans the portals the dialog opens.** The tag picker's dropdown renders as a *sibling* of the dialog, not a descendant, so a trap written as `dialog.contains(target)` would let Tab walk straight out of the modal. Tab off the last control of such a panel returns into the dialog, and Shift+Tab off the first control wraps to the last control of the panel rather than of the dialog. Any new portal opened from inside the viewer has to join the same trap.
- **Escape is scoped.** Escape inside the tag picker closes the picker, not the viewer. Escape closes the viewer even after focus has moved to the body, because the handler is not bound to the dialog element.
- Tab wraps inside the dialog, focus starts on the dialog, and on close focus returns to the control that opened the viewer, falling back to the tile when the original element was unmounted by row virtualization. A caller can override the destination with `restoreFocusTo`.
- Arrow keys are handled on the dialog, not on `window`, and are ignored while focus is in a text field, a select, or any editable control.

All of the above is covered by executed browser regressions; see [Verification status](#verification-status).

Inside it:

- Metadata, tags, and job associations for the image. The jobs request is a TanStack query keyed on the image ID, so a slow response for a previously viewed image cannot land on the current one.
- Previous/Next navigation that continues past the last loaded image: the viewer prefetches near the review boundary and Next stays enabled while another page exists.
- An "Annotate" button for each job of the image.
- A strip with the images before and after it.
- Zoom with the wheel, `+`, `-`, a double click, and `0` to fit. A drag moves the picture.
- The labels of the image with their counts. Pointing at one leaves only its shapes, and a click keeps it that way.
- A Retry control when the image itself fails to load, inside the focus trap.
- The same per-label visibility and confidence rules the thumbnails use.
- A badge when the loaded geometry is a capped subset, and a badge naming the preview resolution when the source image is larger than the preview.

**Resolution.** The picture is a thumbnail of up to 1,024 px until it is zoomed. Then the original file is loaded from `GET /api/v1/share/original`, and a note says so until it is there.

Returning from the annotation editor does not restore the grid's scroll position. Instead the gallery header offers an explicit "Resume at {filename}" action, driven by a `sessionStorage` entry written when you leave for the annotation editor.

## Export

The export snapshot is the gallery's filter contract — the same object, not a hand-built subset. Search, aspect ratio, quality, sharpness, brightness, contrast, uniqueness, RGB, issues, the annotation-count filters, the file-path pattern, and the include/exclude match modes all survive into the export.

The export wizard offers a scope choice between the images you selected and everything matching the current filters. The selected-images branch carries the selection as `image_uids` on the same contract.

The export preview reports the scope it resolved — the image count, which contract fields are active, and whether the export covers the whole project pool — so the scope is stated before an export is created rather than being a bare number.

The export execution resolves images through the same canonical query as the preview, ordered deterministically, so a manifest of an unchanged project does not reshuffle between exports. Membership is resolved when each request arrives, so a preview and a later run can differ if the project changes in between; the UI says so.

## Charts

*Analytics*, the strip at the right edge (key `G`), opens three boards beside the gallery: *Images* for whole images, *Objects* for the pixels inside each box and polygon, and *Annotations* for where the objects are and which shape and label they have. Each is open once or not at all, which is why `panel-tabs.ts` knows a board by its type and nothing else.

**A bar is a filter.** What a bar, a cell or an area counts is what the gallery finds when it is chosen. That is why the API sends with every bar its edges and its largest number (`edges`, `highs`), and the page turns them into a filter without any arithmetic of its own (`barsFilter` in `board-logic.ts`). The first bar has everything below it and the last one everything above, so their filters are open on that side.

**A chart leaves out its own filter and follows all others.** So a chosen range stays one among others and can be moved or widened. `OWN_FILTERS` in `services/explore_board.py` says which filters belong to which chart.

**Images are counted on one board, objects on the two others.** An image can have objects in several bars, so a bar of objects also says on how many images they are, which is the number the gallery then shows.

**Scales come from the whole project.** Bars do not move when a filter changes, and the grey bars of all images stay comparable. Edges fall on the limits of the quality check, so a striped area always covers whole bars.

One request answers a board, in three steps with a file each:

1. `repositories/explore_board.py` reads every image and every object once, in a packed form that goes straight into numpy. A filter that belongs to a chart is not applied yet: each row gets a bit that says whether it meets it.
2. `services/board_counts.py` puts the bits together for each chart, without its own filter, and counts. It knows no database.
3. `services/explore_board.py` says which chart counts what, and `services/board_scales.py` where its bars begin and end.

So one more filter costs next to nothing. On 10,000 images with 74,000 objects a board takes between 0.1 and 0.3 seconds, most of it for reading the rows.

The older endpoints (`dataset-stats`, `enhanced-dataset-stats`, `annotation-analysis` and the others) are still there for other programs, such as the MCP server. The web app no longer asks them.

The sidebar aggregation endpoint (`/explore/sidebar`) is a separate path, but it takes the same filters. Its facet semantics are described under [Sidebar facets](#sidebar-facets-what-the-numbers-describe).

### What is measured of an object

The board *Objects* has the numbers of the image check, but of the pixels inside one box or outline (`services/object_measures.py`).

- **When.** When somebody presses *Measure*. A task of the worker then measures every object of the project that has no numbers, and what people draw meanwhile. One photo is opened once for all its objects, at most 8 at the same time. With photos of 12 megapixels that are about 16 photos per second with 10 objects on each.
- **What counts.** The pixels in their original size, since a smaller copy of an object looks sharper. The sharpness at the edge looks one pixel beyond it. An object smaller than a pixel has one.
- **Where it is kept.** In `detection_measures` and `segmentation_measures`, one row for each object. A row without numbers belongs to a photo that could not be read, so that it is not tried again and again. When an object gets another place or shape, a trigger of the database deletes its row, whoever made the change. The label and the confidence may change.
- **How far it is** stands in Redis and not in a table. A task goes on only while the record there names it, so *Stop* deletes the record. What was measured is kept.
- **Filters.** `object_*` are about one object, box or polygon. Together with `labels`, `box_*` or `polygon_*` they ask for the same object: with `object_brightness_max` and a label, an image matches when an object of this label is that dark. The list of single objects shows exactly those.

### Adding a chart

1. A filter for it, if there is none: `RANGE_NAMES` in `lib/explore-filter-contract.ts` and `ImageFilterParams` in api-core. The compiler then asks for its name in `filterChips.tsx` and `exportScopes.ts`.
2. Its bars: the number in `repositories/project_image.py` or `repositories/shape_filters.py`, its scale in `services/board_scales.py`, and both in the board of `services/explore_board.py`. A filter that is not called like its chart goes into `OWN_FILTERS`, and every filter of a chart into `IMAGE_FILTERS` or `OBJECT_FILTERS`.
3. A file in `components/analytics/boards/image/` or `annotation/`, or a line in `quality-charts.ts`, which *Images* and *Objects* share, or `ObjectTile.tsx` if it only shows one more number. It is a `Tile` with a `Histogram`, `Heatmap`, `Scatter` or `Rows` from `components/analytics/boards/`, which bring the keyboard, the tooltip and the choice along.
4. A title that stands out and says what is counted, a finding in one small sentence below it, and the median or the scale.
5. `test_explore_boards.py` checks every bar against the gallery. Add the chart to the list in `page-journeys.mjs`, which does the same in a browser for some of them.

## Saved views and URL state

The Explore view serialises to the URL as a versioned `view` parameter: base64url-encoded JSON, schema version 1, validated with Zod on read.

- Filters and sort live in the view's filter half; density and overlay toggles live in a separate display half, so a display preference never changes dataset membership.
- A view written by a newer version of the gallery, or a hand-edited or truncated one, resolves to "no view" plus a message the UI shows as a dismissible banner. The gallery stays unfiltered rather than throwing.
- The older base64 `filter` parameter used by export history links still decodes, and is replaced by a `view` parameter on the next write.
- URL writes use `replace`, so changing a filter does not flood the history stack. Back and Forward between two different views re-apply the view.
- A share action produces the absolute URL for the current view.
- `sort` is accepted and round-tripped but not sent to the server: the explore endpoint has no sort parameter yet.

## Requests and caching

- The gallery and analytics requests carry TanStack Query's abort signal through to Axios, so a superseded filter's request is cancelled rather than racing the current one.
- Shared thumbnail fetching is **reference counted**: several mounted tiles can share one request, and a tile unmounting does not abort a request another mounted tile still needs.
- Blob results are held in an LRU cache (1,200 entries / 256 MiB) that is cleared when the authentication token changes, so one session cannot serve another session's images.
- Overlay geometry flags are deliberately **not** part of the gallery query key. They are a display preference, and putting them in the key meant that toggling the overlay changed the key and discarded every loaded page — twenty pages of scrolling lost to a display toggle. The flags are read at fetch time instead: turning geometry on triggers an explicit refetch so the loaded pages gain the geometry they lack, and turning it off keeps what is already downloaded while later pages are fetched without it. The only thing given up is shedding geometry that has already been transferred, which was never the saving worth having.
- The sidebar aggregation query key is the serialised filter contract, so flipping a tag from include to exclude no longer reuses the previous cache entry.

## Persistence

| What | Where |
| --- | --- |
| Sidebar width | `localStorage` — `explorePanelWidth` |
| Width of the charts, once it was changed | `localStorage` — `exploreChartsWidth` |
| Charts that are open | `localStorage` — `explore-analytics-panels-{projectId}` |
| Visibility settings | `localStorage` — `explore-visibility-{projectId}` |
| Labels drawn and lowest confidence drawn | `localStorage` — `annotation-filters-{projectId}` |
| "Resume at" image | `sessionStorage` — `explore-resume-{projectId}` |
| Current view (filters, sort, display) | The URL's `view` parameter |

## Key API calls

- `projectImagesApi.explore`
- `projectImagesApi.getSidebarAggregations`
- `projectImagesApi.bulkTag` / `bulkUntag`, and the scoped `bulkTagScope` / `bulkUntagScope` / `bulkTagPreviewScope`
- `tagsApi.*` and `tagCategoriesApi.*`
- `sharedImagesApi.getImageJobs`
- The exports preview and create endpoints

---

# Verification status

This section exists so that "the document says so" is never mistaken for "someone checked". It is the whole of what was executed, as of 2026-09-12.

**Executed and passing.** `pytest src/tests` in `apps/api-core` — **188 passed**, up from 27 at the branch point — covering the canonical filter contract, gallery/export/analytics/sidebar parity, deterministic ordering, the annotated predicate across all four annotation kinds, the export preview's counts and warning, zero-match handling, facet scoping, and the set-based bulk-tag write and its ceilings. The suite also passes with SQLAlchemy warnings promoted to errors (`-W "error::sqlalchemy.exc.SAWarning"`), which is how a self cross-join in the export preview was found. `node tests/browser-regressions.mjs` in `apps/web` — **12/12**, up from 5/5 — covering, for this feature, the image dialog's modal semantics and inertness, arrow keys versus editable controls, Escape after a backdrop click and backdrop click versus drag, focus across a portal the dialog opens and that portal's own Escape, focus restoration to the opening control and its `restoreFocusTo` override, the viewer's job-response race, and authenticated-image cache isolation across sessions. `tsc -b --force` — **0 errors**. `npm run build` — passes. `npm run lint` — 485 problems, against 503 at the branch point; this is a pre-existing backlog, not a clean gate.

**Added on 2027-01-01.** `tests/page-journeys.mjs` drives the drag, the two halves, Escape, the review in the grid and in the large view, its undo, and a verdict that cannot be saved. `tests/browser-regressions.mjs` stops at a check of the Quality page, "crops that are not shown", which fails on the code before this change as well; the checks of Explore come before it and pass.

**Not executed.** No screen reader, no real touch input and no 200 % zoom. No live resize while the large view is open. No controlled-failure run of the three error states.

# Measurements

Made with `node tests/explore-bench.mjs` on 2027-01-01: a project of 10,000 images, headless Chrome at 1440 × 900, the stack of `tests/stack.sh` on a busy machine. The build before and the one after the redesign took turns, three times each; the numbers are the middle ones. Compare them with each other, not with a screen.

| | Before | After |
| --- | --- | --- |
| First picture, 270 ms away from the server | 1,760 ms | 1,767 ms |
| Fifteen pictures, 270 ms away | 2,250 ms | 1,788 ms |
| Requests until the page is there | 145 | 78 |
| Scrolling at size XS, 2,000 px a second | 13 frames a second | 32 frames a second |
| Tiles without a picture during that | 57% | 22% |
| Scrolling at size M | 57 frames a second | 59 frames a second |

The first picture waits for the sign-in, the project and the list of images, one after the other, so packs do not help it.

---

# Known limits

Real constraints a maintainer will otherwise be bitten by:

- The gallery container is `role="group"`, not `role="grid"`. The APG layout-grid contract is not implemented.
- Touch targets meet WCAG 2.2 SC 2.5.8 (24 × 24 CSS px), not SC 2.5.5 Enhanced (44 × 44).
- Annotation preview truncation flags mean the per-image cap was reached. They are not an overflow count.
- The project total is not displayed, because no unfiltered project image count is available to the gallery container.
- Removing a numeric range clears it rather than widening it to sentinel bounds. Any new range filter must follow that rule; a widened range still narrows the gallery, the export and the saved-view link.
- Grid scroll position is not restored when returning from the annotation editor; the "Resume at" action stands in for it.
- `sort` round-trips through a saved view but is not sent, because the explore endpoint has no sort parameter and the toolbar has no sort selector.
- Performance was measured on one machine and with sample data only, see [Measurements](#measurements).
- Pagination is offset-based. Ordering is now deterministic, but insert/delete/rename during browsing, and first-page versus deep-page query plans, have not been tested or measured.
- Browser coverage is narrow. Twelve regressions run in a real browser (see [Verification status](#verification-status)) and they cover the image dialog and the authenticated-image cache only. The grid's keyboard navigation, the filter chips and count readout, the sidebar facets and their sliders, the saved-view error banner, Back/Forward, the pagination footer, the thumbnail tier selection, and the viewer's overlay-bounds observer are verified by reading the source, not by driving a browser.
- No screen reader, real touch input, 200 % zoom, narrow-viewport layout, or live resize while the viewer is open has been exercised. Every accessibility statement in this document that is not listed under Verification status was verified by reading the source.
- The project total is still not displayed. It was briefly displayed as a *filtered* total, which was worse; the readout now omits the third count rather than substituting one.

---

# Planned

Nothing in this section exists yet.

- **Cursor pagination, count caching, and bounded query pages.** All three are deferred pending measurement. Bounded pages in particular would require backward loading and scroll/focus anchoring before they could replace the current flattened list.
- **A sort selector**, which would make the `sort` field already carried in saved views meaningful.
- **Discovery workflows** — duplicate comparison built on the existing perceptual hashes, and similarity search. These are unvalidated product opportunities, not committed work.

---

# Comparisons with other tools

The earlier version of this document carried a twelve-row feature matrix across CVAT, FiftyOne, Encord, Label Studio, and Roboflow, plus a "Competitors Lack" table. **That material has been removed.** It was published without recorded evidence: no product edition, no date checked, no workflow, and no link to a page that supports the specific claim. Several rows were also refuted by the vendors' own documentation.

This repository does not establish a ranking of CVAT, Encord, Label Studio, or Roboflow. Do not reintroduce one without, per comparison, the product edition, the date checked, the exact workflow, and a link to the official page that shows it.

One correction is worth recording, because the removed matrix asserted the opposite:

| Claim | Evidence |
| --- | --- |
| The FiftyOne App provides filtering and sorting from its own UI, not only through Python. | [FiftyOne App user guide](https://docs.voxel51.com/user_guide/app.html), fetched 2026-09-12. Its "Using the sidebar" section is marked available in Open Source and Enterprise and contains "Filtering sample fields" and "Sorting in the grid"; the page states the App "provides UI elements in both grid view and expanded sample view that you can use to filter your dataset". |

That is the whole of what was verified. In particular, interactive tagging, saved views, and similarity search in the FiftyOne App were **not** confirmed on that page when it was fetched on 2026-09-12 — the anchors `#saving-views` and `#image-similarity` cited in earlier research were not present — so no claim is made about them in either direction.

---

# Demo recordings

**There are no demo recordings.** The previous version of this document contained a table of `[GIF_PLACEHOLDER]` links, which rendered as broken images, and a recording guide for material that was never produced. Both have been removed rather than left as dead links.

If recordings are made later, put them under `docs/assets/gifs/` named `explore-gallery-{feature}.gif` (or `.webp`) and link them from the relevant section above — next to the behaviour they show, not in a separate marketing table. Record only interactions that exist; the Known limits section lists what a recording must not imply.

---

## Sources

Pages fetched and checked on 2026-09-12:

- [FiftyOne App user guide](https://docs.voxel51.com/user_guide/app.html)

Standards referenced:

- [WCAG 2.2 Understanding SC 2.5.8: Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
- [WAI-ARIA APG: Dialog (Modal) pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
- [WAI-ARIA APG: Grid pattern](https://www.w3.org/WAI/ARIA/apg/patterns/grid/) — referenced as the contract this gallery deliberately does **not** implement.
