#!/usr/bin/env python
"""Fill a scratch database and share folder with a realistic amount of data.

Used to time the app before and after a change, in the API and in a real browser. It refuses to touch a database that already has users, so it cannot be pointed at a live one by accident.

    cd apps/api-core
    DATABASE_URL_SYNC=postgresql://... SHARE_ROOT=/tmp/share PYTHONPATH=src .venv/bin/python bench/seed_realistic.py

What it creates (deterministic for a given --seed):

* 5 users: `admin@example.com` (admin) and `annotator1..4@example.com`, all with the password in SEED_PASSWORD.
* Project 1, "Street scenes": `--images` pool images across 5 tasks and 100-image jobs. Roughly 40 % carry boxes and polygons, all have quality metrics, most have tags.
* In project 1, the first job is the dense one: its first images hold 2 000, 1 000, 500 and 200 annotations, for canvas timing.
* 40 small projects with members, tasks and activity, for the project list and dashboard.

Image files are a small set of generated JPEGs hard-linked under many names, so 10 000 pool images take a few hundred megabytes at most.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import os
import random
import uuid
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import psycopg
from PIL import Image, ImageDraw

from app.config import settings
from app.core.security import hash_password

SEED_PASSWORD = "Bench-pass-2026!"
LABELS = [
    ("car", "#EF4444"),
    ("person", "#3B82F6"),
    ("bicycle", "#10B981"),
    ("bus", "#F59E0B"),
    ("truck", "#8B5CF6"),
    ("traffic light", "#EC4899"),
    ("road sign", "#14B8A6"),
    ("tree", "#84CC16"),
    ("building", "#6366F1"),
    ("dog", "#F97316"),
    ("bench", "#06B6D4"),
    ("motorbike", "#A855F7"),
]
SIZES = [(1920, 1080), (1920, 1080), (1280, 960), (1080, 1920), (4000, 3000)]
DENSE = [2000, 1000, 500, 200]


def make_image(job: tuple[Path, int, int, int, list[tuple]]) -> tuple[Path, int, int, int]:
    """Render one JPEG with photo-like detail: gradient sky, the given shapes and sensor noise."""
    path, seed, w, h, shapes = job
    np_rng = np.random.default_rng(seed)
    top, bottom = np_rng.integers(40, 230, (2, 3))
    ramp = np.linspace(0, 1, h)[:, None, None]
    base = (top * (1 - ramp) + bottom * ramp) * np.ones((1, w, 1))
    small_noise = np_rng.normal(0, 14, (h // 4, w // 4, 3)).repeat(4, 0).repeat(4, 1)
    base[: small_noise.shape[0], : small_noise.shape[1]] += small_noise
    img = Image.fromarray(base.clip(0, 255).astype("uint8"))
    draw = ImageDraw.Draw(img)
    for box, color, is_rectangle in shapes:
        (draw.rectangle if is_rectangle else draw.ellipse)(
            box, fill=color, outline="black", width=3
        )
    img.save(path, quality=85)
    return path, w, h, path.stat().st_size


def make_images(root: Path, rng: random.Random, unique: int) -> list[tuple[Path, int, int, int]]:
    """Render `unique` JPEGs, several at a time. The random numbers are drawn here, in order, so the result does not depend on who is first."""
    source_dir = root / "_source"
    source_dir.mkdir(parents=True, exist_ok=True)
    jobs = []
    for i in range(unique):
        w, h = SIZES[i % len(SIZES)]
        shapes = []
        for _ in range(35):
            x, y = rng.randint(0, w), rng.randint(0, h)
            sw, sh = rng.randint(w // 40, w // 6), rng.randint(h // 40, h // 5)
            color = tuple(rng.randint(0, 255) for _ in range(3))
            shapes.append(([x, y, x + sw, y + sh], color, rng.random() < 0.5))
        jobs.append((source_dir / f"{i:03d}.jpg", i, w, h, shapes))
    with ProcessPoolExecutor(min(8, os.cpu_count() or 1)) as pool:
        return list(pool.map(make_image, jobs))


def polygon(rng: random.Random, cx: float, cy: float, r: float, points: int) -> list[list[float]]:
    result = []
    for k in range(points):
        a = 2 * math.pi * k / points
        rr = r * (0.8 + 0.2 * rng.random())
        result.append(
            [
                round(min(max(cx + rr * math.cos(a), 0), 1), 5),
                round(min(max(cy + rr * math.sin(a), 0), 1), 5),
            ]
        )
    return result


class Copier:
    """Collects rows per table and writes them with COPY."""

    def __init__(self, conn):
        self.conn = conn

    def write(self, table: str, columns: list[str], rows: list[tuple]) -> None:
        buf = io.StringIO()
        for row in rows:
            cells = []
            for value in row:
                if value is None:
                    cells.append("\\N")
                else:
                    text = str(value)
                    cells.append(
                        text.replace("\\", "\\\\").replace("\t", "\\t").replace("\n", "\\n")
                    )
            buf.write("\t".join(cells) + "\n")
        statement = f"COPY {table} ({', '.join(columns)}) FROM STDIN"
        with self.conn.cursor() as cur, cur.copy(statement) as copy:
            copy.write(buf.getvalue())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images", type=int, default=10_000)
    parser.add_argument("--unique-images", type=int, default=60)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args()

    rng = random.Random(args.seed)
    root = Path(settings.SHARE_ROOT)
    conn = psycopg.connect(settings.DATABASE_URL_SYNC.replace("+psycopg://", "://", 1))
    cur = conn.cursor()
    cur.execute("SELECT count(*) FROM users")
    if cur.fetchone()[0]:
        raise SystemExit("This database already has users. Point the seed at an empty scratch one.")

    def uid() -> str:
        return str(uuid.UUID(int=rng.getrandbits(128), version=4))

    files = make_images(root, rng, args.unique_images)
    copy = Copier(conn)
    password = hash_password(SEED_PASSWORD)

    users = [(uid(), "admin@example.com", "admin", "Bench Admin", "admin", password)]
    users += [
        (uid(), f"annotator{i}@example.com", f"annotator{i}", f"Annotator {i}", "member", password)
        for i in range(1, 5)
    ]
    copy.write("users", ["id", "email", "username", "full_name", "role", "hashed_password"], users)
    user_ids = [u[0] for u in users]

    # Projects: one large, forty small.
    projects = [
        (
            1,
            "Street scenes",
            "street-scenes",
            "Benchmark project",
            "{classification,detection,segmentation}",
            user_ids[0],
        )
    ]
    projects += [
        (
            i,
            f"Project {i:02d}",
            f"project-{i:02d}",
            f"Small project {i}",
            "{classification,detection,segmentation}",
            user_ids[0],
        )
        for i in range(2, 42)
    ]
    copy.write(
        "projects", ["id", "name", "slug", "description", "annotation_types", "owner_id"], projects
    )
    copy.write(
        "project_members",
        ["project_id", "user_id", "role"],
        [
            (p[0], u, "owner" if n == 0 else "annotator")
            for p in projects
            for n, u in enumerate(user_ids)
        ],
    )
    labels = {
        p[0]: [(uid(), p[0], name, color) for name, color in LABELS[: 12 if p[0] == 1 else 4]]
        for p in projects
    }
    copy.write(
        "labels",
        ["id", "project_id", "name", "color"],
        [row for rows in labels.values() for row in rows],
    )
    label_ids = [row[0] for row in labels[1]]

    categories, tags = [], []
    for p in projects:
        base = uid()
        categories.append((base, p[0], "uncategorized", "Uncategorized", "#6B7280", 0, "t"))
        if p[0] == 1:
            for c, name in enumerate(["weather", "time of day", "camera", "city", "road type"]):
                cid = uid()
                categories.append((cid, 1, name, name.title(), "#10B981", c + 1, "f"))
                tags += [(uid(), 1, cid, f"{name} {k}", "#10B981") for k in range(8)]
    copy.write(
        "tag_categories",
        ["id", "project_id", "name", "display_name", "color", "sidebar_order", "is_uncategorized"],
        categories,
    )
    copy.write("tags", ["id", "project_id", "category_id", "name", "color"], tags)

    # Pool images.
    shared, pool, quality, image_tags_rows = [], [], [], []
    tags_by_category: dict[str, list] = {}
    for tag in tags:
        tags_by_category.setdefault(tag[2], []).append(tag)
    for i in range(args.images):
        path, w, h, size = files[i % len(files)]
        name = f"frame_{i:06d}.jpg"
        rel = f"street/batch_{i // 1000:02d}/{name}"
        dest = root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        if not dest.exists():
            os.link(path, dest)
        sid = uid()
        shared.append((sid, rel, name, w, h, round(w / h, 4), size, "image/jpeg", user_ids[0]))
        pool.append((1, sid, user_ids[0]))
        channel = [round(rng.random(), 4) for _ in range(3)]
        issues = [k for k in ("blur", "low_contrast", "too_dark") if rng.random() < 0.06]
        quality.append(
            (
                sid,
                *[round(rng.betavariate(5, 2), 4) for _ in range(4)],
                *channel,
                round(rng.betavariate(5, 2), 4),
                json.dumps(issues),
                "completed",
            )
        )
        for cid, options in tags_by_category.items():
            if rng.random() < 0.7:
                image_tags_rows.append((1, sid, rng.choice(options)[0], cid, user_ids[0]))
    copy.write(
        "shared_images",
        [
            "id",
            "file_path",
            "filename",
            "width",
            "height",
            "aspect_ratio",
            "file_size_bytes",
            "mime_type",
            "registered_by",
        ],
        shared,
    )
    copy.write("project_images", ["project_id", "shared_image_id", "added_by"], pool)
    copy.write(
        "image_quality_metrics",
        [
            "shared_image_id",
            "sharpness",
            "brightness",
            "contrast",
            "uniqueness",
            "red_avg",
            "green_avg",
            "blue_avg",
            "overall_quality",
            "issues",
            "status",
        ],
        quality,
    )
    copy.write(
        "shared_image_tags",
        ["project_id", "shared_image_id", "tag_id", "category_id", "created_by"],
        image_tags_rows,
    )

    # Tasks, jobs, job images, annotations for the large project; light tasks for the others.
    tasks, jobs, images, detections, segmentations, activity = [], [], [], [], [], []
    job_id = 0
    images_per_task = math.ceil(args.images / 5 / 100) * 100

    def annotate(image_id: str, boxes: int, polys: int, small: bool = False) -> None:
        for _ in range(boxes):
            size = rng.uniform(0.005, 0.03) if small else rng.uniform(0.02, 0.25)
            x, y = rng.uniform(0, 1 - size), rng.uniform(0, 1 - size)
            source = "manual" if rng.random() < 0.5 else "sam3"
            detections.append(
                (
                    uid(),
                    image_id,
                    rng.choice(label_ids),
                    x,
                    y,
                    x + size,
                    y + size,
                    None if source == "manual" else round(rng.uniform(0.4, 1), 3),
                    source,
                    user_ids[1],
                )
            )
        for _ in range(polys):
            r = rng.uniform(0.004, 0.015) if small else rng.uniform(0.02, 0.12)
            cx, cy = rng.uniform(r, 1 - r), rng.uniform(r, 1 - r)
            points = polygon(rng, cx, cy, r, rng.randint(20, 90))
            xs, ys = [p[0] for p in points], [p[1] for p in points]
            segmentations.append(
                (
                    uid(),
                    image_id,
                    rng.choice(label_ids),
                    json.dumps(points),
                    min(xs),
                    min(ys),
                    max(xs),
                    max(ys),
                    round(math.pi * r * r, 6),
                    round(rng.uniform(0.4, 1), 3),
                    "sam3",
                    user_ids[1],
                )
            )

    for t in range(5):
        task_id = t + 1
        chunk = shared[t * images_per_task : (t + 1) * images_per_task]
        done_total = 0
        for j in range(0, len(chunk), 100):
            job_id += 1
            part = chunk[j : j + 100]
            done = 0
            for seq, s in enumerate(part):
                image_id = uid()
                dense = job_id == 1 and seq < len(DENSE)
                annotated = dense or rng.random() < 0.4
                images.append(
                    (
                        image_id,
                        job_id,
                        s[2],
                        s[1],
                        s[3],
                        s[4],
                        s[6],
                        s[7],
                        seq,
                        "t" if annotated else "f",
                        s[0],
                    )
                )
                if dense:
                    annotate(image_id, DENSE[seq] // 2, DENSE[seq] - DENSE[seq] // 2, small=True)
                elif annotated:
                    annotate(image_id, rng.randint(3, 20), rng.randint(1, 10))
                done += annotated
            done_total += done
            status = rng.choice(["pending", "assigned", "in_progress", "completed", "review"])
            jobs.append((job_id, task_id, j // 100, rng.choice(user_ids), status, len(part), done))
        tasks.append(
            (task_id, 1, f"Task {task_id}", user_ids[1], "in_progress", len(chunk), done_total)
        )
    for p in projects[1:]:
        for _ in range(3):
            task_id = len(tasks) + 1
            tasks.append((task_id, p[0], f"Task {task_id}", rng.choice(user_ids), "pending", 0, 0))
            for seq in range(5):
                job_id += 1
                jobs.append((job_id, task_id, seq, rng.choice(user_ids), "pending", 0, 0))
        activity += [
            (p[0], "task", uid(), "Task", "created", user_ids[0], "Bench Admin") for _ in range(20)
        ]
    activity += [
        (1, "image", uid(), f"frame_{k:06d}.jpg", "updated", rng.choice(user_ids), "Bench Admin")
        for k in range(5000)
    ]

    copy.write(
        "tasks",
        ["id", "project_id", "name", "assignee_id", "status", "total_images", "annotated_images"],
        tasks,
    )
    copy.write(
        "jobs",
        [
            "id",
            "task_id",
            "sequence_number",
            "assignee_id",
            "status",
            "total_images",
            "annotated_images",
        ],
        jobs,
    )
    copy.write(
        "images",
        [
            "id",
            "job_id",
            "filename",
            "s3_key",
            "width",
            "height",
            "file_size_bytes",
            "mime_type",
            "sequence_number",
            "is_annotated",
            "shared_image_id",
        ],
        images,
    )
    copy.write(
        "detections",
        [
            "id",
            "image_id",
            "label_id",
            "x_min",
            "y_min",
            "x_max",
            "y_max",
            "confidence",
            "source",
            "created_by",
        ],
        detections,
    )
    copy.write(
        "segmentations",
        [
            "id",
            "image_id",
            "label_id",
            "polygon",
            "bbox_x_min",
            "bbox_y_min",
            "bbox_x_max",
            "bbox_y_max",
            "area",
            "confidence",
            "source",
            "created_by",
        ],
        segmentations,
    )
    # The pixels of most objects are measured. Numbers of their own, so that the rest of the data stays the same
    pixel_rng = random.Random(8)
    histogram = "{" + ",".join(["312"] * 96) + "}"
    for kind, objects in (("detection", detections), ("segmentation", segmentations)):
        measures = []
        for row in objects:
            if pixel_rng.random() < 0.05:
                continue
            light = pixel_rng.betavariate(4, 4)
            channels = [min(1, max(0, light + pixel_rng.gauss(0, 0.12))) for _ in range(3)]
            measures.append(
                (
                    row[0],
                    *(round(channel, 4) for channel in channels),
                    round(sum(channels) / 3, 4),
                    round(pixel_rng.betavariate(3, 6), 4),
                    round(pixel_rng.lognormvariate(6, 1.5), 1),
                    histogram,
                )
            )
        copy.write(
            f"{kind}_measures",
            [
                "object_id",
                "red",
                "green",
                "blue",
                "brightness",
                "contrast",
                "laplacian",
                "pixel_histogram",
            ],
            measures,
        )
    copy.write(
        "project_activity",
        [
            "project_id",
            "entity_type",
            "entity_id",
            "entity_name",
            "action",
            "actor_id",
            "actor_name",
        ],
        activity,
    )
    for table in ("projects", "tasks", "jobs"):
        cur.execute(
            f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), (SELECT max(id) FROM {table}))"
        )
    conn.commit()
    conn.autocommit = True
    cur.execute("ANALYZE")
    print(
        json.dumps(
            {
                "users": len(users),
                "projects": len(projects),
                "pool_images": len(shared),
                "jobs": len(jobs),
                "job_images": len(images),
                "detections": len(detections),
                "segmentations": len(segmentations),
                "image_tags": len(image_tags_rows),
                "activity": len(activity),
            }
        )
    )


if __name__ == "__main__":
    main()
