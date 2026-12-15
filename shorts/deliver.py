"""Upload finished files to Google Drive with rclone (never posts anywhere)."""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

from .util import log, retry, run


def destination(cli_value: str | None = None) -> str | None:
    """`remote:folder` from --drive or the DRIVE_DEST environment variable."""
    return (cli_value or os.environ.get("DRIVE_DEST") or "").strip() or None


def check(dest: str | None) -> tuple[bool, str]:
    """Can we upload right now? Returns (ok, reason)."""
    if not dest:
        return False, "no destination: set DRIVE_DEST='remote:folder' or pass --drive remote:folder"
    if ":" not in dest:
        return False, f"destination {dest!r} must look like remote:folder"
    if not shutil.which("rclone"):
        return False, "rclone is not installed"
    remote = dest.split(":", 1)[0] + ":"
    remotes = run(["rclone", "listremotes"], check=False, quiet=True).stdout.decode().split()
    if remote not in remotes:
        return False, (f"rclone remote '{remote}' is not configured on this machine "
                       f"(configured: {', '.join(remotes) or 'none'})")
    return True, "ok"


def upload(files: list[Path], dest: str, subfolder: str = "") -> dict:
    ok, why = check(dest)
    if not ok:
        log.warning(f"Drive upload skipped: {why}")
        return {"status": "blocked", "reason": why}
    target = dest.rstrip("/") + (f"/{subfolder}" if subfolder else "")
    for f in files:
        retry(lambda f=f: run(["rclone", "copyto", f, f"{target}/{f.name}", "--retries", "3",
                               "--low-level-retries", "5", "--stats", "0"], timeout=1800),
              attempts=3, delay=5, what=f"upload {f.name}")
    listing = json.loads(run(["rclone", "lsjson", target, "--files-only"], quiet=True).stdout or b"[]")
    remote_sizes = {e["Name"]: e["Size"] for e in listing}
    missing = [f.name for f in files if remote_sizes.get(f.name) != f.stat().st_size]
    if missing:
        return {"status": "failed", "reason": f"verification failed for {missing}"}
    return {"status": "uploaded", "paths": [f"{target}/{f.name}" for f in files]}
