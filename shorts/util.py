"""Paths, logging, command execution and stage caching shared by every stage."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shlex
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Callable, Iterable, TypeVar

ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "models"
FONTS = ROOT / "assets" / "fonts"
WORK = ROOT / "work"
OUTPUT = ROOT / "output"
LOGS = ROOT / "logs"
SPECS = ROOT / "specs"
INPUT = ROOT / "input"
BIN = ROOT / "bin"            # repo-local static ffmpeg/rclone fallbacks (gitignored)
TOPICS = ROOT / "topics.csv"

# Bump when a change to the code should invalidate cached stage outputs.
PIPELINE_VERSION = "1.0.0"

if BIN.is_dir():
    os.environ["PATH"] = f"{BIN}{os.pathsep}{os.environ.get('PATH', '')}"

W, H, FPS = 1080, 1920, 30

log = logging.getLogger("shorts")


# --------------------------------------------------------------------------- logging
_SECRET_NAME = re.compile(r"(TOKEN|SECRET|PASSW|API_?KEY|CREDENTIAL|AUTH)", re.I)
_SECRET_INLINE = re.compile(
    r'(?i)("?(?:access_token|refresh_token|client_secret|token|api_key|password)"?\s*[:=]\s*)"?[^\s",}]+'
)


def redact(text: str) -> str:
    """Remove secrets from anything that is about to be logged.

    Values of secret-looking environment variables and of every RCLONE_CONFIG_*
    variable are masked, as are inline key=value / "key": "value" secrets.
    """
    if not text:
        return text
    for name, value in os.environ.items():
        if value and len(value) >= 6 and (_SECRET_NAME.search(name) or name.startswith("RCLONE_CONFIG_")):
            text = text.replace(value, "***")
    return _SECRET_INLINE.sub(r"\1***", text)


class _RedactingFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = redact(str(record.msg))
        return True


def setup_logging(name: str = "run", verbose: bool = False) -> Path:
    LOGS.mkdir(parents=True, exist_ok=True)
    path = LOGS / f"{name}-{time.strftime('%Y%m%d-%H%M%S')}.log"
    log.setLevel(logging.DEBUG)
    log.handlers.clear()
    fh = logging.FileHandler(path, encoding="utf-8")
    fh.setLevel(logging.DEBUG)
    fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)-7s %(message)s"))
    ch = logging.StreamHandler(sys.stdout)
    ch.setLevel(logging.DEBUG if verbose else logging.INFO)
    ch.setFormatter(logging.Formatter("%(asctime)s %(message)s", "%H:%M:%S"))
    for h in (fh, ch):
        h.addFilter(_RedactingFilter())
        log.addHandler(h)
    log.info(f"log file: {path.relative_to(ROOT)}")
    return path


# --------------------------------------------------------------------------- commands
class CommandError(RuntimeError):
    def __init__(self, cmd: list[str], code: int, stderr: str):
        self.cmd, self.code, self.stderr = cmd, code, stderr
        super().__init__(f"command failed (exit {code}): {redact(shlex.join(map(str, cmd)))}\n{stderr}")


def _tail(text: str | bytes | None, lines: int = 25) -> str:
    if not text:
        return ""
    if isinstance(text, bytes):
        text = text.decode("utf-8", "replace")
    return "\n".join(text.strip().splitlines()[-lines:])


def run(cmd: Iterable[Any], *, check: bool = True, timeout: float | None = None,
        input: bytes | None = None, env: dict | None = None, quiet: bool = False) -> subprocess.CompletedProcess:
    """Run a command, logging it (redacted) with its duration and output tail."""
    cmd = [str(c) for c in cmd]
    (log.debug if quiet else log.info)("$ " + redact(shlex.join(cmd)))
    t0 = time.time()
    proc = subprocess.run(cmd, input=input, capture_output=True, timeout=timeout,
                          env={**os.environ, **(env or {})})
    log.debug(f"  exit={proc.returncode} ({time.time() - t0:.1f}s)")
    if proc.returncode != 0:
        err = redact(_tail(proc.stderr) or _tail(proc.stdout))
        log.debug("  stderr: " + err)
        if check:
            raise CommandError(cmd, proc.returncode, err)
    return proc


T = TypeVar("T")


def retry(fn: Callable[[], T], *, attempts: int = 3, delay: float = 2.0, what: str = "step") -> T:
    """Call fn up to `attempts` times with backoff; re-raise the last error."""
    last: Exception | None = None
    for i in range(1, attempts + 1):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001 - every failure is retried, then reported
            last = e
            log.warning(f"{what}: attempt {i}/{attempts} failed: {redact(str(e)).splitlines()[0][:300]}")
            if i < attempts:
                time.sleep(delay * i)
    assert last is not None
    raise last


# --------------------------------------------------------------------------- caching
def digest(obj: Any) -> str:
    blob = json.dumps(obj, sort_keys=True, default=str).encode()
    return hashlib.sha256(blob + PIPELINE_VERSION.encode()).hexdigest()[:16]


def file_digest(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:16]


class Stage:
    """A cached pipeline stage: re-runs only when its inputs (or the code version) change."""

    def __init__(self, workdir: Path, name: str, inputs: Any):
        self.name = name
        self.dir = workdir / name
        self.key = digest(inputs)
        self.meta_path = self.dir / ".stage.json"

    def path(self, name: str) -> Path:
        return self.dir / name

    def done(self, *outputs: str) -> bool:
        if not self.meta_path.exists():
            return False
        try:
            meta = json.loads(self.meta_path.read_text())
        except ValueError:
            return False
        return meta.get("key") == self.key and all((self.dir / o).exists() for o in outputs)

    def begin(self) -> "Stage":
        self.dir.mkdir(parents=True, exist_ok=True)
        if self.meta_path.exists():
            self.meta_path.unlink()
        return self

    def finish(self, **info: Any) -> None:
        self.meta_path.write_text(json.dumps({"key": self.key, "finished": time.time(), "info": info}, indent=2))

    def info(self) -> dict:
        try:
            return json.loads(self.meta_path.read_text()).get("info", {})
        except (OSError, ValueError):
            return {}


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False))
    tmp.replace(path)


def read_json(path: Path) -> Any:
    return json.loads(Path(path).read_text())
