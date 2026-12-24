#!/usr/bin/env python
"""Time the slow things a user starts and then waits for: exports, saving annotations, and SAM3 prompts.

    .venv/bin/python bench/bench_jobs.py --core http://127.0.0.1:28711 [--sam3 http://127.0.0.1:28710 --image photo.jpg] [--out result.json]

Needs data from seed_realistic.py and a running Celery worker. Exports are timed from the request to the finished file. The save test writes 200 new boxes to one image through the sync endpoint the canvas uses, then deletes them again.
"""

from __future__ import annotations

import argparse
import json
import statistics
import time

import httpx

PASSWORD = "Bench-pass-2026!"
P = "/api/v1/projects/1"


def timed(fn):
    start = time.perf_counter()
    value = fn()
    return round((time.perf_counter() - start) * 1000), value


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--core", required=True)
    parser.add_argument("--sam3")
    parser.add_argument("--image")
    parser.add_argument("--out")
    parser.add_argument("--large", action="store_true", help="also export 2000 image files")
    args = parser.parse_args()
    results: dict[str, object] = {}

    core = httpx.Client(base_url=args.core, timeout=120)
    login = core.post(
        "/api/v1/auth/login", data={"username": "admin@example.com", "password": PASSWORD}
    )
    login.raise_for_status()
    core.headers["Authorization"] = f"Bearer {login.json()['data']['access_token']}"

    def export(mode: str, fmt: str, images: bool, snapshot: dict) -> dict:
        body = {
            "export_mode": mode,
            "output_format": fmt,
            "include_images": images,
            "filter_snapshot": snapshot,
        }
        preview_ms, _ = timed(lambda: core.post(f"{P}/exports/preview", json=body))
        start = time.perf_counter()
        created = core.post(f"{P}/exports", json=body)
        if created.status_code >= 400:
            return {"error": created.text[:200]}
        export_id = created.json()["data"]["id"]
        missing = 0
        while True:
            data = core.get(f"{P}/exports/{export_id}").json()["data"]
            if data is None:  # answered before its own transaction was committed
                missing += 1
                continue
            if data["status"] in ("completed", "failed") or time.perf_counter() - start > 90:
                break
            time.sleep(0.05)
        return {
            "status": data["status"],
            "ms": round((time.perf_counter() - start) * 1000),
            "preview_ms": preview_ms,
            "404s_after_create": missing,
            "error": data.get("error_message"),
        }

    annotated = {"is_annotated": True}
    results["export COCO segmentation, ~4000 images"] = export(
        "segmentation", "coco_json", False, annotated
    )
    results["export COCO detection, all 10000"] = export("detection", "coco_json", False, {})
    results["export COCO detection with 100 image files"] = export(
        "detection", "coco_json", True, {"job_id": 1}
    )
    if args.large:
        results["export COCO detection with 2000 image files"] = export(
            "detection", "coco_json", True, {"task_ids": [1]}
        )

    # Save path: what the canvas does on autosave.
    image_id = core.get("/api/v1/jobs/1/images?page_size=20").json()["data"]
    image_id = (image_id.get("images") or image_id.get("items"))[9]["id"]
    label_id = core.get(f"{P}/labels").json()["data"][0]["id"]
    boxes = [
        {
            "label_id": label_id,
            "x_min": 0.1 + i * 0.001,
            "y_min": 0.1,
            "x_max": 0.2 + i * 0.001,
            "y_max": 0.2,
        }
        for i in range(200)
    ]
    ms, response = timed(
        lambda: core.post(
            f"/api/v1/images/{image_id}/annotations/detections/bulk", json={"detections": boxes}
        )
    )
    results["save 200 boxes in bulk"] = {"ms": ms, "status": response.status_code}
    if response.status_code < 400:
        ids = [d["id"] for d in response.json()["data"]]
        ms, response = timed(
            lambda: core.request(
                "DELETE",
                f"/api/v1/images/{image_id}/annotations/detections/bulk",
                json={"detection_ids": ids, "ids": ids},
            )
        )
        results["delete 200 boxes in bulk"] = {"ms": ms, "status": response.status_code}

    if args.sam3 and args.image:
        sam3 = httpx.Client(base_url=args.sam3, timeout=120)
        photo = open(args.image, "rb").read()

        def prompt(path: str, unique: bool, data: dict) -> tuple[int, dict]:
            # A changed trailing byte makes a new content hash, so the image encoder cannot be skipped.
            payload = photo + (str(time.time_ns()).encode() if unique else b"")
            ms, r = timed(
                lambda: sam3.post(
                    path, files={"image": ("photo.jpg", payload, "image/jpeg")}, data=data
                )
            )
            r.raise_for_status()
            return ms, r.json()

        w_h_box = json.dumps([[50, 400, 240, 900, 1]])
        for label, path, data in (
            ("text", "/api/v1/sam3/inference/text", {"text_prompt": "person"}),
            ("bbox", "/api/v1/sam3/inference/bbox", {"bounding_boxes": w_h_box}),
            (
                "point",
                "/api/v1/sam3/inference/point",
                {"points": "[[145, 650]]", "point_labels": "[1]"},
            ),
        ):
            first = [prompt(path, True, data) for _ in range(5)]
            again = [prompt(path, False, data) for _ in range(6)][1:]
            results[f"SAM3 {label} prompt"] = {
                "new_image_ms": statistics.median(m for m, _ in first),
                "same_image_ms": statistics.median(m for m, _ in again),
                "objects": (again[0][1].get("data") or again[0][1]).get("num_objects"),
            }

    for name, value in results.items():
        print(f"{name:46s} {json.dumps(value)}")
    if args.out:
        with open(args.out, "w") as handle:
            json.dump(results, handle, indent=2)


if __name__ == "__main__":
    main()
