# The annotation page

`pages/AnnotationApp.tsx` puts the page together. Everything that changes many times a second (pointer, view, hover, drag) stays out of React's state, and everything a user draws goes through one store and one queue.

## Drawing

`Canvas.tsx` holds one Konva stage with four layers: the image, every shape that is not selected (`ShapesLayer`), the selected shapes with their handles (`SelectionLayer`), and what is being drawn with the crosshair (`DraftLayer`). Text over the canvas is plain HTML (`CanvasOverlays`, `AnnotationTooltip`, `AnnotationContextMenu`).

- `ShapesLayer` is a single Konva node that shows one picture, `shape-bitmap.ts`. The picture is kept between frames: a change repaints its surroundings, panning shifts it, zooming stretches it when painting anew takes longer than 8 ms. `paint.ts` knows how shapes and labels look.
- Konva does not find out what the pointer is on. `hit-test.ts` does, with a grid over the shapes. Only the resize handles of selected boxes are Konva nodes that listen.
- `observable.ts` holds values that change with the pointer. `view.ts` (zoom and offset), `useHover.ts` and the `CanvasState` of `gestures.ts` are made of them, so only what shows such a value is updated.
- `pointer.ts` turns mouse, pen and touch into gestures, `gestures.ts` says what a press, drag or click does to the annotations, `useCanvasKeys.ts` does the same for keys. Keys of the page itself are in `lib/shortcuts.ts`; the list a user sees is `components/annotation/ShortcutsHelp.tsx`.

## Annotations

1. An edit is a list of `{ before, after }`, made in `hooks/useAnnotationActions.ts`. It is applied to the store (`lib/annotation-store.ts`), noted in the history of its image (`annotation-history.ts`) and given to the saver.
2. In a job, `lib/annotation-saver.ts` keeps for every edited annotation what the user wants stored and which version the server has. It sends the difference to `POST /api/v1/jobs/{id}/annotations/sync` after the chosen interval, on leaving the page, and again after a failure. Edits made while a request is on its way go with the next one. When an answer is lost, it first asks which rows exist, so nothing is created twice. An edit the server refuses does not hold up the others.
3. A shape has a front-end ID from the moment it is drawn. The server stores it as the attribute `frontendId` and answers with the ID of its row, which later updates and deletes need. The saver outlives the page, so leaving does not lose anything.
4. `lib/annotation-loader.ts` loads annotations per image, the one on screen first. Loaded rows never replace an edit that is not stored yet.

Without a job the page keeps images, labels and annotations in IndexedDB (`hooks/useStorage.ts`, `lib/storage.ts`).

## Images and models

`hooks/useCanvasImage.ts` keeps the image on screen and its neighbours decoded (`lib/image-cache.ts`) and drops requests for images the user has left. While a SAM3 tool is open, `hooks/usePreparedImage.ts` has the service encode the image once the user has stayed on it for 300 ms; `lib/sam3-prompt.ts` sends the image itself when that key is unknown or has expired.

## Tests

- `npm test` runs the unit tests next to the files.
- `node tests/annotation-page.mjs` checks in a browser what the page does and what is stored afterwards, also with a slow or failing API.
- `node tests/annotation-ai.mjs` checks the AI tools with faked models.
- `node tests/annotation-look.mjs --against <other build>` compares how two builds draw the same annotations.
- `node tests/journey-bench.mjs` measures. With 2,000 shapes on an image, hovering, panning, zooming and drawing keep up with the screen.

All but the first need a running stack with the data of `apps/api-core/bench/seed_realistic.py`.
