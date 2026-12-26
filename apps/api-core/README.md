# API Core

FastAPI service behind the web app: sign-in and users, projects, tasks and jobs, annotations, the file share, storage connections, Explore filters and analytics, quality control, exports, and the registry of external models (BYOM) with its inference proxy. Data is in PostgreSQL in every mode, including development. Exports and image-quality analysis run in a Celery worker with Redis as the queue.

## Run it

`make docker-up` from the repository root starts it together with everything it needs, on http://localhost:18711 (interactive API reference at `/docs`). On the host:

```bash
cp .env.example .env    # set DATABASE_URL, DATABASE_URL_SYNC, REDIS_URL and JWT_SECRET_KEY
uv sync
cd src && uv run alembic upgrade head && cd ..
make -C ../.. core-run
```

## Layout

Requests go Router → Service → Repository → database. Routers do not query the database, and repositories hold no business rules.

| Path | Contents |
| --- | --- |
| `src/app/routers/` | HTTP endpoints |
| `src/app/services/` | Business rules, exports, inference proxies, storage |
| `src/app/repositories/` | SQL |
| `src/app/models/`, `src/app/schemas/` | Tables and request/response shapes |
| `src/app/tasks/` | Celery jobs |
| `src/migrations/` | Alembic; run it from `src/` |
| `src/tests/` | pytest on real PostgreSQL: the one of `make test-db-up`, or else a throwaway container |
| `bench/` | Realistic seed data and timing scripts |

## Checks

```bash
make core-format
make core-lint
make core-test         # on half of the cores; WORKERS=4 sets the number
make core-test-unit    # without a database
```

## Measure performance

`bench/seed_realistic.py` fills an empty database with 10,000 images, 700 jobs and about 72,000 annotations. It refuses to run on a database that already has users. `bench/bench_api.py` then times the main endpoints, for one server or several side by side, and `bench/bench_jobs.py` times exports, bulk saves and SAM3 prompts. Each script lists its options with `--help`.
