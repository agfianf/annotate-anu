# The annotation page

`pages/AnnotationApp.tsx` puts the page together. Everything that changes many times a second (pointer, view, hover, drag) stays out of React's state, and everything a user draws goes through one store and one queue.

## Drawing

`Canvas.tsx` holds one Konva stage with four layers: the image, every shape that is not selected (`ShapesLayer`), the selected shapes with their handles (`SelectionLayer`), and what is being drawn with the crosshair (`DraftLayer`). Text over the canvas is plain HTML (`CanvasOverlays`, `AnnotationTooltip`, `AnnotationContextMenu`).

- `ShapesLayer` is a single Konva node that shows one picture, `shape-bitmap.ts`. The picture is kept between frames: a change repaints its surroundings, panning shifts it, zooming stretches it when painting anew takes longer than 8 ms. `paint.ts` knows how shapes and labels look.
- Konva does not find out what the pointer is on. `hit-test.ts` does, with a grid over the shapes. Only the resize handles of selected boxes are Konva nodes that listen. The grid is made once for all shapes; what is selected is only left out of it (`ShownAnnotations`), so selecting does not make it again.
- `DraftLayer` and the coordinates at the pointer are drawn without React, since they change with every move.
- `ZoomControls.tsx` has the zoom buttons and the small map.
- `observable.ts` holds values that change with the pointer. `view.ts` (zoom and offset), `useHover.ts` and the `CanvasState` of `gestures.ts` are made of them, so only what shows such a value is updated.
- `pointer.ts` turns mouse, pen and touch into gestures, `gestures.ts` says what a press, drag or click does to the annotations, `useCanvasKeys.ts` does the same for keys. Keys of the page itself are in `lib/shortcuts.ts`; the list a user sees is `components/annotation/ShortcutsHelp.tsx`.

- `points.ts` knows which points of selected polygons are chosen (`CanvasState.points`). A polygon whose number of points changed has none chosen any more.
- `OverlapLayer.tsx` marks what `lib/overlaps.ts` found. That file and its clipping library (`clipper2-ts`) are loaded when somebody asks for overlaps; `hooks/useOverlaps.ts` holds the pair that is looked at. A shape has one outline, so a hole is reached through a slit without width, which the non-zero fill leaves empty.

## Annotations

1. An edit is a list of `{ before, after }`, made in `hooks/useAnnotationActions.ts`. It is applied to the store (`lib/annotation-store.ts`), noted in the history of its image (`annotation-history.ts`) and given to the saver.
2. In a job, `lib/annotation-saver.ts` keeps for every edited annotation what the user wants stored and which version the server has. It sends the difference to `POST /api/v1/jobs/{id}/annotations/sync` after the chosen interval, on leaving the page, and again after a failure. Edits made while a request is on its way go with the next one. When an answer is lost, it first asks which rows exist, so nothing is created twice. An edit the server refuses does not hold up the others.
3. A shape has a front-end ID from the moment it is drawn. The server stores it as the attribute `frontendId` and answers with the ID of its row, which later updates and deletes need. The saver outlives the page, so leaving does not lose anything.
4. `lib/annotation-loader.ts` loads the annotations of the image on screen by itself and first, and those of others up to 50 images at a time (`POST /api/v1/jobs/{id}/annotations/batch`). How many annotations an image has comes with the list of images, so the thumbnails need no annotations for their numbers. Loaded rows never replace an edit that is not stored yet.

## Suggestions

In a job, what a model finds with a text prompt, boxes or Auto-Detect is no annotation yet. It is stored in its own table, `predictions`, so exports, counts and reviews leave it out. Magic Select still makes annotations, because the user points at each object.

- `hooks/useJobStorage.ts` keeps suggestions in a second store. They have the shape of an annotation with `isSuggestion`, so the same code finds, draws and lists them. `hooks/useSuggestions.ts` holds what is chosen, the confidence of the slider and the tab of the list.
- Accepting is one edit: the suggestion goes and an annotation with its `predictionId` comes. The saver sends the two together, so undo takes both back, and a suggestion that was accepted twice makes one annotation.
- What somebody rejected is remembered, and the server leaves it out when a model finds it again. Removing an annotation that was a suggestion counts as rejecting it.
- Deciding on a whole job happens on the server (`POST /api/v1/jobs/{id}/predictions/decide`), after the page has saved its edits. `reopen` with the IDs of the answer takes it back.

- Simplifying a job, a set, a task or a project happens on the server too (`components/simplify/`), and the page loads what changed again. What the page has itself, such as the image on screen, is simplified in the browser with `lib/simplify.ts`. Both keep to the same rules.

Without a job there are no suggestions, and models make annotations right away. The page then keeps images, labels and annotations in IndexedDB (`hooks/useStorage.ts`, `lib/storage.ts`).

## Images and models

`hooks/useCanvasImage.ts` keeps the image on screen and its neighbours decoded (`lib/image-cache.ts`) and drops requests for images the user has left. While a SAM3 tool is open, `hooks/usePreparedImage.ts` has the service encode the image once the user has stayed on it for 300 ms; `lib/sam3-prompt.ts` sends the image itself when that key is unknown or has expired.

## Tests

- `bun run test` runs the unit tests next to the files.
- `node tests/annotation-page.mjs` checks in a browser what the page does and what is stored afterwards, also with a slow or failing API.
- `node tests/annotation-ai.mjs` checks the AI tools with faked models.
- `node tests/annotation-look.mjs --against <other build>` compares how two builds draw the same annotations.
- `node tests/annotation-bench.mjs` counts requests and times loading, saving, drawing, panning and selecting. Timings depend on what else the computer does, so run two builds at the same time to compare them.
- `node tests/journey-bench.mjs` measures. With 2,000 shapes on an image, hovering, panning, zooming and drawing keep up with the screen.

All but the first need a stack with the data of `apps/api-core/bench/seed_realistic.py`, which `tests/stack.sh up` starts. `make test-e2e` does that and runs the first two browser scripts.
