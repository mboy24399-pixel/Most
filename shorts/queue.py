"""topics.csv: the work queue. Rows are processed top to bottom.

status values:
  (empty)/pending  waiting to be produced
  rendered         video passed QA, not yet in Drive (delivery is retried next run)
  done             passed QA and uploaded to Drive
  needs_script     no spec and no script writer available (re-checked every run)
  failed           exhausted retries (see notes); rerun with --retry-failed
  skipped          left out on purpose (e.g. off-niche); never produced
"""
from __future__ import annotations

import csv
import io
import re
import time
import urllib.request
from pathlib import Path

from .util import TOPICS, log

# series, score and source were added by the content brain (new columns go last, so older files still load)
FIELDS = ["id", "topic", "slug", "spec", "status", "updated", "output", "drive", "notes", "series", "score", "source"]
_SLUG = re.compile(r"[^a-z0-9]+")


def slugify(topic: str) -> str:
    return _SLUG.sub("-", topic.lower()).strip("-")[:40].strip("-") or "video"


def add_topics(rows: list[dict], items: list[dict], taken_slugs: set[str] | None = None) -> int:
    """Append new topics ({"topic", optional "angle", "series", "score", "source"}) as waiting rows;
    returns how many were added.

    The angle goes in `notes`, where the script writer reads it. Duplicate topics are skipped and
    slugs are made unique against the queue and existing spec files."""
    next_id = max([int(r["id"]) for r in rows if str(r.get("id", "")).isdigit()] or [0]) + 1
    slugs = {r["slug"] for r in rows if r.get("slug")} | set(taken_slugs or ())
    topics = {r["topic"].strip().lower() for r in rows}
    added = 0
    for item in items:
        topic = " ".join(str(item.get("topic", "")).split())
        if not topic or topic.lower() in topics:
            continue
        base = slugify(topic)
        slug, k = base, 2
        while slug in slugs:
            slug, k = f"{base}-{k}", k + 1
        row = {f: "" for f in FIELDS}
        row.update({"id": str(next_id), "topic": topic, "slug": slug, "notes": str(item.get("angle", ""))[:300],
                    "series": str(item.get("series", "")), "score": str(item.get("score", "")),
                    "source": str(item.get("source", ""))[:200]})
        rows.append(row)
        slugs.add(slug)
        topics.add(topic.lower())
        next_id += 1
        added += 1
    return added


def load(path: Path = TOPICS) -> list[dict]:
    if not path.exists():
        return []
    with open(path, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        for k in FIELDS:
            r.setdefault(k, "")
            r[k] = r[k] or ""
    return rows


def save(rows: list[dict], path: Path = TOPICS) -> None:
    tmp = path.with_suffix(".csv.tmp")
    with open(tmp, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    tmp.replace(path)


def pending(rows: list[dict], n: int, retry_failed: bool = False) -> list[dict]:
    ok = {"", "pending", "needs_script"} | ({"failed"} if retry_failed else set())
    return [r for r in rows if r["status"].strip().lower() in ok][:n]


def undelivered(rows: list[dict]) -> list[dict]:
    return [r for r in rows if r["status"] == "rendered" and r["output"]]


def mark(row: dict, **fields: str) -> None:
    row.update({k: str(v) for k, v in fields.items()})
    row["updated"] = time.strftime("%Y-%m-%d %H:%M")


def sync_sheet(rows: list[dict], url: str) -> int:
    """Append topics from a Google Sheet published as CSV (File > Share > Publish to web > CSV).

    The sheet only feeds topics; progress is tracked in topics.csv, so the sheet needs no write
    access. Rows match on `id` (or on the topic text when the sheet has no id column).
    """
    with urllib.request.urlopen(url, timeout=60) as resp:          # honours HTTPS_PROXY
        text = resp.read().decode("utf-8-sig")
    sheet = [{(k or "").strip().lower(): (v or "").strip() for k, v in r.items()} for r in csv.DictReader(io.StringIO(text))]
    by_id = {r["id"]: r for r in rows if r.get("id")}
    by_topic = {r["topic"].strip().lower(): r for r in rows}
    next_id = max([int(r["id"]) for r in rows if r.get("id", "").isdigit()] or [0]) + 1
    added = 0
    for s in sheet:
        topic = s.get("topic", "")
        if not topic:
            continue
        existing = by_id.get(s.get("id", "")) if s.get("id") else by_topic.get(topic.lower())
        if existing:
            for k in ("slug", "spec", "notes"):            # fill blanks only; never touch progress columns
                if s.get(k) and not existing.get(k):
                    existing[k] = s[k]
            continue
        row = {k: "" for k in FIELDS}
        row.update({"id": s.get("id") or str(next_id), "topic": topic, "slug": s.get("slug", ""),
                    "spec": s.get("spec", ""), "notes": s.get("notes", "")})
        next_id = max(next_id, int(row["id"]) + 1) if row["id"].isdigit() else next_id
        rows.append(row)
        by_topic[topic.lower()] = row
        added += 1
    log.info(f"sheet: {len(sheet)} row(s) read, {added} new topic(s) added to topics.csv")
    return added
