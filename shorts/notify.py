"""Delivery to your phone through a Telegram bot (optional).

After a run, the day's videos are sent to your Telegram chat: first a checklist (fact notes, the AI
label reminder, the zip link), then each video with its Facebook post text ready to copy, then the
zip. With Telegram's "Save to Gallery" setting on, the videos land in the phone's storage by
themselves. When a run makes no videos, a short notice with the run's link is sent instead.

Settings: TELEGRAM_BOT_TOKEN (from @BotFather) and TELEGRAM_CHAT_ID (your numeric user id). Without
both, nothing is sent. Press Start in your bot once first: a bot cannot open a chat with you. The
token is part of the API address, so neither the address nor raw errors are ever logged.
"""
from __future__ import annotations

import io
import json
import os
import re
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

from .util import OUTPUT, SPECS, log

API = "https://api.telegram.org"
MAX_UPLOAD = 49 * 1024 * 1024          # bots may upload files up to 50 MB
CAPTION_MAX = 1024
TEXT_MAX = 4096
_NAME = re.compile(r"^\d{8}_(.+)-\d+$")  # YYYYMMDD_<slug>-<n>


def configured() -> bool:
    return bool(os.environ.get("TELEGRAM_BOT_TOKEN", "").strip() and os.environ.get("TELEGRAM_CHAT_ID", "").strip())


def _call(method: str, fields: dict, files: dict | None = None) -> dict:
    """POST a Bot API method as multipart/form-data; returns Telegram's JSON (or an error dict)."""
    token = os.environ["TELEGRAM_BOT_TOKEN"].strip()
    boundary = uuid.uuid4().hex
    body = io.BytesIO()
    for k, v in fields.items():
        body.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n'.encode())
        body.write(str(v).encode("utf-8") + b"\r\n")
    for k, (name, path) in (files or {}).items():
        body.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\n'
                   "Content-Type: application/octet-stream\r\n\r\n".encode())
        body.write(Path(path).read_bytes() + b"\r\n")
    body.write(f"--{boundary}--\r\n".encode())
    req = urllib.request.Request(f"{API}/bot{token}/{method}", data=body.getvalue(), method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            try:
                err = json.loads(e.read().decode("utf-8", "replace"))
            except (ValueError, OSError):
                err = {}
            wait = (err.get("parameters") or {}).get("retry_after")
            if e.code == 429 and wait and attempt < 2:
                time.sleep(min(float(wait), 60) + 1)
                continue
            if e.code >= 500 and attempt < 2:
                time.sleep(5 * (attempt + 1))
                continue
            return {"ok": False, "error_code": e.code, "description": str(err.get("description", ""))[:200]}
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            if attempt < 2:
                time.sleep(5 * (attempt + 1))
                continue
            return {"ok": False, "description": f"network error ({type(e).__name__})"}
    return {"ok": False, "description": "gave up after retries"}


def _ok(resp: dict, what: str) -> int:
    if resp.get("ok"):
        return 1
    log.warning(f"telegram: {what} not sent ({resp.get('error_code', '')} {resp.get('description', '')})".strip())
    return 0


def _order(mp4: Path) -> tuple[int, str]:
    """Sort by the run's video number (<slug>-1, -2, ...) so they arrive in the order they were made."""
    m = re.search(r"-(\d+)$", mp4.stem)
    return (int(m.group(1)) if m else 10**6, mp4.name)


def spec_for(mp4: Path) -> dict:
    m = _NAME.match(mp4.stem)
    path = SPECS / f"{m.group(1)}.json" if m else None
    if path and path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
    return {}


def post_caption(spec: dict, fallback: str) -> str:
    """The Facebook post text: title, description and hashtags, ready to paste."""
    post = spec.get("post", {})
    parts = [post.get("title") or spec.get("title") or fallback, post.get("description", ""),
             " ".join(post.get("hashtags", []))]
    text = "\n\n".join(p for p in parts if p)
    return text if len(text) <= CAPTION_MAX else text[:CAPTION_MAX - 1] + "…"


def _day(date: str) -> str:
    try:
        return time.strftime("%d %b %Y", time.strptime(date, "%Y%m%d"))
    except ValueError:
        return date


def checklist(date: str, items: list[tuple[str, dict]], zip_url: str = "") -> str:
    lines = [f"🎬 Aaj ki {len(items)} reel(s) — {_day(date)}",
             "Har video ke saath uska Facebook caption hai: copy karke paste karo.",
             "Post karte waqt Facebook pe AI label ON karo (voice AI ki hai).", "",
             "Fact notes (post se pehle ek nazar):"]
    for i, (name, spec) in enumerate(items, 1):
        gen = spec.get("generated", {}) or {}
        check, slot = gen.get("fact_check", ""), gen.get("slot") or {}
        if check == "passed" and gen.get("fact_check_passes") == 2:
            check = "passed, 2 passes"
        lines.append(f"{i}. {spec.get('title') or name}" + (f"  [fact check: {check}]" if check else ""))
        if slot.get("post_time"):
            lines.append(f"   🕒 {slot.get('series') or spec.get('series', '')} · post at {slot['post_time']['ist']} "
                         f"({slot['post_time']['et']})")
        lines += [f"   • {n}" for n in spec.get("post", {}).get("sources", [])[:4]]
    if zip_url:
        lines += ["", f"⬇️ Aaj ki zip (Download folder mein): {zip_url}"]
    try:                                       # Saturdays: a nudge for the learning loop's Sunday report
        if time.strptime(date, "%Y%m%d").tm_wday == 5:
            lines += ["", "📊 Kal Sunday report hai: aaj Facebook Insights > Reels (last 7 days) ka screenshot is bot ko bhej do."]
    except ValueError:
        pass
    text = "\n".join(lines)
    return text if len(text) <= TEXT_MAX else text[:TEXT_MAX - 1] + "…"


def send_day(date: str, zip_path: Path | None = None, zip_url: str = "", run_url: str = "") -> int:
    """Send the day's videos, captions, zip and checklist. Returns the number of videos sent."""
    if not configured():
        log.info("telegram: not set up (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID); nothing sent")
        return 0
    chat = os.environ["TELEGRAM_CHAT_ID"].strip()
    videos = sorted((OUTPUT / date).glob("*.mp4"), key=_order)
    if not videos and os.environ.get("FINAL_RUN", "1").strip() == "0":
        log.info("telegram: no new videos this run; a later timer today will try again (no notice sent)")
        return 0
    if not videos:
        text = f"⚠️ Aaj ({_day(date)}) koi nayi reel nahi bani." + (f"\nWajah yahan dekho: {run_url}" if run_url else "")
        _ok(_call("sendMessage", {"chat_id": chat, "text": text}), "no-video notice")
        return 0
    items = [(v.name, spec_for(v)) for v in videos]
    _ok(_call("sendMessage", {"chat_id": chat, "text": checklist(date, items, zip_url),
                              "disable_web_page_preview": "true"}), "checklist")
    sent = 0
    for video, (_, spec) in zip(videos, items):
        if video.stat().st_size > MAX_UPLOAD:
            log.warning(f"telegram: {video.name} is over 50 MB; skipped (use the zip link)")
            continue
        sent += _ok(_call("sendVideo", {"chat_id": chat, "caption": post_caption(spec, video.stem),
                                        "supports_streaming": "true", "width": 1080, "height": 1920},
                          {"video": (video.name, video)}), video.name)
    if zip_path and Path(zip_path).is_file():
        if Path(zip_path).stat().st_size <= MAX_UPLOAD:
            _ok(_call("sendDocument", {"chat_id": chat, "caption": f"Saari videos + caption files ({_day(date)})"},
                      {"document": (f"reels-{date}.zip", zip_path)}), "zip")
        elif zip_url:
            _ok(_call("sendMessage", {"chat_id": chat, "text": f"Zip 50 MB se badi hai, link se lo: {zip_url}"}),
                "zip notice")
    log.info(f"telegram: sent {sent} of {len(videos)} video(s)")
    return sent
