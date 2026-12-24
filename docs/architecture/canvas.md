# Annotation canvas

The annotation page draws with Konva and stays responsive with thousands of shapes on one image. Three decisions make that possible:

- **Values that change with the pointer never enter React's state.** Zoom, offset, hover and drags are small observable values, and only the parts that show them update.
- **All shapes that are not selected are one cached picture.** An edit repaints only its surroundings, and panning moves the picture instead of drawing the shapes again. Only selected shapes, with their handles, are separate Konva nodes.
- **The page itself works out what the pointer is on**, with a grid over the shapes, instead of asking Konva to test every node.

The layers, the files behind them and the browser tests are described next to the code in `apps/web/src/components/canvas/README.md`. How edits reach the server is in `docs/architecture/annotation-sync.md`.

To measure a change, run `node tests/journey-bench.mjs` in `apps/web` against a stack that holds the data of `apps/api-core/bench/seed_realistic.py`.
