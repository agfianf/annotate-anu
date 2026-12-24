#!/usr/bin/env python
"""Time the API's read endpoints over HTTP, on one server or two, against data from seed_realistic.py.

    .venv/bin/python bench/bench_api.py --server after=http://127.0.0.1:28711 --server before=http://127.0.0.1:28721 --stats-dsn postgresql://... --out result.json

With two servers every repetition alternates between them, so noise on a shared machine reaches both equally. Reported per endpoint: median and worst time, response size on the wire (gzip accepted, as in a browser), and the number of SQL statements one request runs (needs pg_stat_statements and --stats-dsn).
"""

from __future__ import annotations

import argparse
import json
import statistics
import time

import httpx
import psycopg

PASSWORD = "Bench-pass-2026!"
P = "/api/v1/projects/1"

ENDPOINTS = {
    "auth me": "/api/v1/auth/me",
    "projects list": "/api/v1/projects",
    "project detail": P,
    "project labels": f"{P}/labels",
    "project tasks": f"{P}/tasks",
    "project members": f"{P}/members",
    "project activity": f"{P}/activity",
    "task jobs": "/api/v1/tasks/1/jobs",
    "job detail": "/api/v1/jobs/1",
    "job images": "/api/v1/jobs/1/images?page_size=100",
    "project pool": f"{P}/images?page_size=100",
    "pool available": f"{P}/images/available?page_size=100",
    "explore page 1": f"{P}/explore?page=1&page_size=100",
    "explore page 50": f"{P}/explore?page=50&page_size=100",
    "explore no geometry": f"{P}/explore?page=1&page_size=100&include_bboxes=false&include_polygons=false",
    "explore search": f"{P}/explore?page=1&page_size=100&search=frame_0012",
    "explore quality filter": f"{P}/explore?page=1&page_size=100&quality_min=0.7&is_annotated=true",
    "explore sidebar": f"{P}/explore/sidebar",
    "annotations, 2000 on image": "/api/v1/images/{dense}/annotations",
    "annotations, typical image": "/api/v1/images/{typical}/annotations",
    "analytics dataset": f"{P}/analytics/dataset-stats",
    "analytics enhanced": f"{P}/analytics/enhanced-dataset-stats",
    "analytics annotation": f"{P}/analytics/annotation-analysis",
    "analytics classes": f"{P}/analytics/class-balance",
    "analytics heatmap": f"{P}/analytics/spatial-heatmap",
    "analytics dimensions": f"{P}/analytics/dimension-insights",
    "tag categories": f"{P}/tag-categories",
    "tags": f"{P}/tags",
    "file browser root": "/api/v1/share?path=",
    "file browser 1000 files": "/api/v1/share?path=street/batch_00",
    "admin users": "/api/v1/admin/users",
    "shared images": "/api/v1/shared-images?page_size=100",
    "exports list": f"{P}/exports",
}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", action="append", required=True, help="name=url")
    parser.add_argument("--stats-dsn", help="superuser DSN with pg_stat_statements installed")
    parser.add_argument("--reps", type=int, default=7)
    parser.add_argument("--only", help="substring filter on endpoint names")
    parser.add_argument("--out")
    args = parser.parse_args()
    servers = dict(s.split("=", 1) for s in args.server)
    clients = {}
    for name, url in servers.items():
        client = httpx.Client(base_url=url, timeout=60, headers={"Accept-Encoding": "gzip"})
        login = client.post(
            "/api/v1/auth/login", json={"email": "admin@example.com", "password": PASSWORD}
        )
        if login.status_code == 422:
            login = client.post(
                "/api/v1/auth/login", data={"username": "admin@example.com", "password": PASSWORD}
            )
        login.raise_for_status()
        client.headers["Authorization"] = f"Bearer {login.json()['data']['access_token']}"
        clients[name] = client

    stats = None
    if args.stats_dsn:
        conn = psycopg.connect(args.stats_dsn, autocommit=True)
        stats = conn.cursor()

    def statements() -> int:
        stats.execute("SELECT coalesce(sum(calls), 0) FROM pg_stat_statements")
        return int(stats.fetchone()[0])

    first = next(iter(clients.values()))
    job_images = first.get("/api/v1/jobs/1/images?page_size=10").json()["data"]
    job_images = job_images.get("images") or job_images.get("items") or job_images
    ids = {"dense": job_images[0]["id"], "typical": job_images[7]["id"]}

    results: dict[str, dict] = {}
    for label, path in ENDPOINTS.items():
        if args.only and args.only not in label:
            continue
        path = path.format(**ids)
        samples: dict[str, list[float]] = {name: [] for name in clients}
        row: dict[str, dict] = {name: {} for name in clients}
        for name, client in clients.items():
            before = statements() if stats else 0
            response = client.get(path)
            row[name]["status"] = response.status_code
            row[name]["queries"] = statements() - before - 1 if stats else None
            row[name]["kb"] = round(response.num_bytes_downloaded / 1024, 1)
        for rep in range(args.reps):
            order = list(clients) if rep % 2 else list(clients)[::-1]
            for name in order:
                start = time.perf_counter()
                try:
                    clients[name].get(path)
                except httpx.TransportError:
                    # A server closes the connection after an unhandled error; ask again on a new one
                    start = time.perf_counter()
                    clients[name].get(path)
                samples[name].append((time.perf_counter() - start) * 1000)
        for name in clients:
            row[name]["ms"] = round(statistics.median(samples[name]), 1)
            row[name]["max_ms"] = round(max(samples[name]), 1)
        results[label] = row
        print(
            f"{label:28s} "
            + "  ".join(
                f"{n}: {r['status']} {r['ms']:8.1f} ms {r['kb']:8.1f} KB {r['queries']}q"
                for n, r in row.items()
            ),
            flush=True,
        )
    if args.out:
        with open(args.out, "w") as handle:
            json.dump(results, handle, indent=2)


if __name__ == "__main__":
    main()
