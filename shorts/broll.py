"""Optional real footage from Pexels (free licence, no attribution required; we credit anyway).

Used only when PEXELS_API_KEY is set. A beat whose script has a "broll" search phrase gets a portrait clip
behind its animation; the clip is cut to the beat, scaled to 1080x1920 and handed to the motion engine as
JPEG frames. Every failure here is non-fatal: the beat simply keeps its animated background.
"""
from __future__ import annotations

import json
import os
import subprocess
import urllib.parse
import urllib.request
from pathlib import Path

from .util import FPS, ROOT, WORK, log

API = "https://api.pexels.com/v1/videos/search"
CACHE = WORK / "_broll_cache"


def configured() -> bool:
    """Stock footage is off unless BROLL=on: the Pexels licence is not one of the channel's allowed
    licences (MIT, Apache, OFL, CC0, CC-BY), so it needs an explicit choice."""
    on = os.environ.get("BROLL", "off").lower() in ("1", "on", "yes")
    return on and bool(os.environ.get("PEXELS_API_KEY", "").strip())


def _get(url: str, timeout: float = 25) -> bytes:
    req = urllib.request.Request(url, headers={"Authorization": os.environ["PEXELS_API_KEY"].strip(),
                                               "User-Agent": "shorts-pipeline/2.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:   # noqa: S310 - fixed https host
        return r.read()


def _pick_file(video: dict) -> dict | None:
    files = [f for f in video.get("video_files", []) if f.get("file_type") == "video/mp4"
             and (f.get("height") or 0) >= (f.get("width") or 0)]
    if not files:
        return None
    good = [f for f in files if (f.get("height") or 0) >= 1280]
    return min(good, key=lambda f: f["height"]) if good else max(files, key=lambda f: f.get("height") or 0)


def fetch(query: str, seconds: float, dest: Path, seed: int = 0) -> dict | None:
    """Download a portrait clip for `query` and write `seconds` of 1080x1920 JPEG frames into `dest`."""
    if not configured():
        return None
    q = urllib.parse.urlencode({"query": query, "orientation": "portrait", "size": "medium", "per_page": 15})
    data = json.loads(_get(f"{API}?{q}"))
    vids = [v for v in data.get("videos", []) if (v.get("duration") or 0) >= min(seconds, 5) and _pick_file(v)]
    if not vids:
        log.info(f"b-roll: no portrait clip for '{query}'")
        return None
    v = vids[seed % min(len(vids), 5)]
    f = _pick_file(v)
    CACHE.mkdir(parents=True, exist_ok=True)
    src = CACHE / f"pexels-{v['id']}-{f.get('height')}.mp4"
    if not src.exists():
        tmp = src.with_suffix(".part")
        tmp.write_bytes(_get(f["link"], timeout=120))
        tmp.replace(src)
    dest.mkdir(parents=True, exist_ok=True)
    for old in dest.glob("*.jpg"):
        old.unlink()
    start = max(0.0, min(1.0, (v.get("duration") or 0) - seconds))
    cmd = ["ffmpeg", "-y", "-v", "error", "-ss", f"{start:.2f}", "-t", f"{seconds:.2f}", "-i", str(src),
           "-vf", f"scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps={FPS}",
           "-q:v", "4", str(dest / "%04d.jpg")]
    subprocess.run(cmd, check=True, capture_output=True)
    count = len(list(dest.glob("*.jpg")))
    if not count:
        return None
    user = (v.get("user") or {}).get("name") or "Pexels contributor"
    return {"path": str(dest.relative_to(ROOT)), "count": count, "fps": FPS, "credit": user, "url": v.get("url", "")}
