# Web app

The AnnotateANU user interface: React 19, TypeScript, Vite 8, Tailwind 4, Konva for the annotation canvas, TanStack Router, Query, Table and Virtual, and HugeIcons.

## Run it

`make docker-up` from the repository root starts the whole stack with this app on http://localhost:18712. To run only the web app on the host you need Bun 1.5 or newer:

```bash
cp .env.example .env
bun install
bun run dev
```

| Command | What it does |
| --- | --- |
| `bun run dev` | Dev server with hot reload |
| `bun run build` | Typecheck and production build |
| `bun run typecheck` | Types only |
| `bun run lint` | `bun lint` with the rules of `eslint.config.js`; `bun run lint:eslint` runs ESLint itself |
| `bun run test` | Unit tests (`node:test`, files named `*.test.ts` next to the code) |

`VITE_SAM3_API_URL` and `VITE_CORE_API_URL` are built into the browser bundle, so they must be addresses the browser can reach, never container names.

## Where things are

| Path | Contents |
| --- | --- |
| `src/routes/__root.tsx` | Every route, declared by hand. A new page is unreachable until it is added here |
| `src/pages/` | One component per route |
| `src/components/` | Page parts: `canvas/` and `sidebar/` for the annotation page, `explore/`, `export/`, `analytics/`, `qc/`, `admin/`, and shared controls in `ui/` |
| `src/features/file-explorer/` | File share browser and uploads |
| `src/hooks/` | Data loading, filters, shortcuts, autosave |
| `src/lib/` | API clients (`*-client.ts`), annotation conversion and sync, export formats |
| `src/index.css` | Tailwind theme tokens and shared styles |

Icons come from `src/components/ui/icons.tsx`, and every colour choice uses `src/components/ui/ColorPickerPopup.tsx`.

## Browser tests

They use Puppeteer and are run by hand. `make test-e2e` starts a disposable stack with sample data, runs the first three on it with eight browsers at once, and stops it again.

| Script | What it needs |
| --- | --- |
| `bun tests/page-journeys.mjs` | The stack of `tests/stack.sh up`; the pages around the canvas. Changes nothing |
| `bun tests/annotation-page.mjs` | The same stack; drawing, saving, undo, job states. Writes and deletes |
| `bun tests/annotation-ai.mjs` | The same stack; the AI tools with faked models. Writes and deletes |
| `bun tests/browser-regressions.mjs`, `bun tests/sidebar-workflows.mjs` | Nothing; each starts its own page with fake API answers. Run one at a time, they share a port |
| `bun tests/journey-bench.mjs --base <url>` | A running stack filled by `apps/api-core/bench/seed_realistic.py`; prints how long the main journeys take |

## Production image

`docker build --target production .` builds the app and serves it with nginx (`nginx.conf`). Files under `/assets/` have a hash in their name and are cached for a year; `index.html` is checked on every visit, so users get a new version right after a deploy. `/api/v1/sam3/` is passed to the SAM3 service and the rest of `/api/v1/` to api-core.
