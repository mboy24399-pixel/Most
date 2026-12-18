"""Content brain TEST: take today's slot-1 topic, write it the old way and through the content brain,
make the new video, and send the video, a before/after script sheet and a short report to Telegram.

    python -m shorts brain-demo --telegram
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import textwrap
from pathlib import Path

from . import brain, notify, queue, writer
from .util import ROOT, WORK, log

FONTS = ROOT / "assets" / "fonts"


def _spoken(b: dict) -> str:
    return re.sub(r"\[([^\]|]*)\|([^\]]*)\]", r"\2", b.get("say", "")).replace("*", "")


def retention_summary(spec: dict) -> list[tuple[bool, str]]:
    """The retention checks, as (ok, text) lines for the report."""
    beats = spec.get("beats", [])
    gen = (spec.get("generated") or {}).get("brain") or {}
    words = [len(_spoken(b).split()) for b in beats]
    kinds = [str(b["card"].get("type")) for b in beats]
    hits = [f"{i + 1}:{k}" for i, k in enumerate(kinds) if k in brain.INTERRUPT_CARDS and i > 0]
    loop = gen.get("loop") or {}
    last = brain._words(_spoken(beats[-1])) if beats else set()
    back, seen = [], set()                     # the hook's own words that come back in the last line
    for w in re.findall(r"[A-Za-z0-9']+", _spoken(beats[0]) if beats else ""):
        stem = brain._words(w)
        if stem and stem <= last and w.lower() not in seen:
            seen.add(w.lower())
            back.append(w.lower())
    grade = brain.fk_grade(" ".join(_spoken(b) for b in beats))
    return [
        (bool(words) and words[0] <= 11, f"hook {words[0] if words else 0} words (max 11)"),
        (bool(words) and max(words) <= 15, f"longest beat {max(words) if words else 0} words (max 15)"),
        (bool(loop.get("question")), f"open loop: \"{loop.get('question', '')}\" -> beat {loop.get('payoff_beat')}"),
        (len(hits) >= 2, f"pattern interrupts: {', '.join(hits) or 'none'}"),
        (bool(back), f"last line calls back to the hook ({', '.join(back) or 'no shared word'})"),
        (grade <= 9, f"reading level grade {grade:.1f} (max 9)"),
        (bool(gen.get("example")), f"concrete example: {gen.get('example', '') or '-'}"),
        (spec.get("generated", {}).get("fact_check") == "passed",
         f"fact check: {spec.get('generated', {}).get('fact_check', '?')} "
         f"({spec.get('generated', {}).get('fact_check_passes', 1)} pass{'' if spec.get('generated', {}).get('fact_check_passes', 1) == 1 else 'es'})"),
    ]


def report(row: dict, spec: dict, rows: list[dict], qa: str, slot: int, date: str) -> str:
    gen = spec.get("generated") or {}
    b = gen.get("brain") or {}
    pt = brain.post_time(date, slot)
    lines = ["🧠 TEST: Content brain (Phase 2) - post mat karna, sirf dekhna hai", "",
             f"Slot {slot} ({brain._date(date):%a}) series: {spec.get('series')}",
             f"Topic: {row['topic']}  (score {row.get('score') or '-'}/100, source: {row.get('source') or '-'})", "",
             "Hooks (5 likhe, judge ne score diye; specific + surprising + visual, true >= 8 zaroori):"]
    for h in b.get("hooks", []):
        mark = "✅" if h["text"] == b.get("hook") else ("•" if h.get("ok") else "✗")
        lines.append(f" {mark} {h['total']:>2}  {h['text']}" + (f"  ({h['why']})" if h.get("why") and not h.get("ok") else ""))
    lines += ["", "Retention pass:"] + [f" {'✓' if ok else '✗'} {t}" for ok, t in retention_summary(spec)]
    lines += ["", f"Title: {spec['post']['title']}", f"Post at: {pt['ist']} ({pt['et']})",
              f"Hashtags: {' '.join(spec['post'].get('hashtags', []))}", "", "Sources:"]
    lines += [f" - {s}" for s in spec["post"].get("sources", [])[:6]]
    waiting = brain.waiting_by_series(rows)
    lines += ["", "Queue (waiting topics per series): " + ", ".join(f"{s.split(' ')[0]} {n}" for s, n in waiting.items()),
              f"Video QA: {qa}"]
    return "\n".join(lines)


def _font(name: str, size: int):
    from PIL import ImageFont
    return ImageFont.truetype(str(FONTS / name), size)


def _frames(mp4: Path | None, out: Path, tag: str, n: int = 5) -> list:
    """n frames spread over a video, as small Pillow images."""
    from PIL import Image
    if not mp4 or not Path(mp4).exists():
        return []
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(mp4)],
                               capture_output=True, text=True).stdout or 0)
    frames = []
    for k in range(n):
        f = out.with_name(f"{tag}{k}.jpg")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{dur * (k + 0.6) / (n + 0.2):.2f}", "-i", str(mp4),
                        "-frames:v", "1", "-vf", "scale=300:533", str(f)], check=False)
        if f.exists():
            frames.append(Image.open(f))
    return frames


def sheet(old: dict | None, new: dict, mp4: Path | None, out: Path, old_mp4: Path | None = None) -> Path:
    """Before/after: the old script and the content-brain script side by side, then frames of the old
    video (when it was made) and of the new one."""
    from PIL import Image, ImageDraw
    W, colw = 1600, 760
    rows = [(t, f) for t, f in (("PEHLE (purana writer) - frames:", _frames(old_mp4, out, "old")),
                                ("AB (content brain) - frames:", _frames(mp4, out, "new"))) if f]
    H = 1500 + 590 * len(rows)
    S = Image.new("RGB", (W, H), (14, 14, 20))
    d = ImageDraw.Draw(S)
    big, mid, small = _font("Montserrat-Black.ttf", 40), _font("Montserrat-Bold.ttf", 25), _font("Poppins-SemiBold.ttf", 23)
    GOOD, BAD = (110, 220, 140), (240, 110, 110)

    def mark(x: int, y: int, ok: bool) -> None:          # a green dot or a red cross (no special glyphs needed)
        if ok:
            d.ellipse([x, y + 7, x + 16, y + 23], fill=GOOD)
        else:
            d.line([(x, y + 7), (x + 16, y + 23)], fill=BAD, width=4)
            d.line([(x, y + 23), (x + 16, y + 7)], fill=BAD, width=4)

    def column(x: int, title: str, spec: dict | None, colour) -> int:
        d.text((x, 30), title, font=big, fill=colour)
        if not spec:
            d.text((x, 100), "(old writer could not write it)", font=mid, fill=(150, 150, 160))
            return 140
        y = 100
        b = (spec.get("generated") or {}).get("brain") or {}
        if b.get("hook"):
            d.text((x, y), f"Hook chosen from {len(b.get('hooks') or [])} (score {b.get('hook_score')}/31)", font=small,
                   fill=(255, 210, 90)); y += 36
        for i, beat in enumerate(spec["beats"]):
            kind = beat["card"].get("type")
            tag = "  (answers the hook)" if (b.get("loop") or {}).get("payoff_beat") == i + 1 else ""
            d.text((x, y), f"{i + 1}. [{kind}]{tag}", font=mid, fill=(120, 200, 255) if kind in brain.INTERRUPT_CARDS else (170, 170, 185))
            y += 34
            for ln in textwrap.wrap(_spoken(beat), 52):
                d.text((x + 24, y), ln, font=small, fill=(235, 235, 240)); y += 30
            y += 10
            if y > 1150:
                d.text((x + 24, y), "...", font=small, fill=(170, 170, 185)); y += 30
                break
        y += 10
        for ok, t in retention_summary(spec):
            mark(x, y, ok)
            d.text((x + 28, y), t[:64], font=small, fill=GOOD if ok else BAD); y += 30
        return y
    top = max(column(30, "PEHLE: purana writer", old, (200, 200, 210)),
              column(30 + colw + 50, "AB: content brain", new, (255, 210, 90))) + 30
    d.line([(W // 2, 20), (W // 2, top - 20)], fill=(60, 60, 70), width=3)
    for r, (title, frames) in enumerate(rows):
        y0 = top + 590 * r
        d.text((30, y0), title, font=mid, fill=(200, 200, 210) if r == 0 and len(rows) == 2 else (255, 210, 90))
        for k, im in enumerate(frames):
            S.paste(im, (30 + k * 312, y0 + 40))
    S.crop((0, 0, W, top + 590 * len(rows) + (0 if rows else 10))).save(out, quality=88)
    return out


def run(date: str, slot: int = 1, telegram: bool = False) -> int:
    from .pipeline import produce
    ok, why = writer.available()
    if not ok:
        log.error(f"brain-demo: no script writer ({why})")
        return 2
    rows = queue.load()
    brain.refill(rows)
    row = brain.pick(rows, date, slot)
    if row is None:
        log.error("brain-demo: no topic waiting")
        return 2
    row = dict(row)
    base = f"brain-demo-{writer.slugify(row['topic'])}"[:56]
    row["slug"] = base
    log.info(f"brain-demo: slot {slot} series {brain.series_for(date, slot)}: {row['topic']} (score {row.get('score')})")
    new_path = writer.write_spec(row)
    if new_path is None:
        log.error("brain-demo: the content brain could not write a valid script")
        return 1
    legacy = {k: v for k, v in row.items() if k not in ("series", "_hook")}
    legacy["slug"] = base + "-old"
    try:
        old_path = writer.write_spec(legacy)
    except Exception as e:  # noqa: BLE001 - the comparison is optional
        log.warning(f"brain-demo: old writer failed ({e})")
        old_path = None
    from .__main__ import _stamp_slot
    _stamp_slot(new_path, date, slot, row)
    res = produce(new_path, 1, date)
    old_mp4 = None
    if old_path:                              # the old script too, at 30 fps: only its frames go in the sheet
        fps = os.environ.get("MOTION_FPS")
        os.environ["MOTION_FPS"] = "30"
        try:
            old_mp4 = produce(old_path, 2, date).mp4
        except Exception as e:  # noqa: BLE001 - the comparison is optional
            log.warning(f"brain-demo: old video failed ({e})")
        finally:
            if fps is None:
                os.environ.pop("MOTION_FPS", None)
            else:
                os.environ["MOTION_FPS"] = fps
    new = json.loads(new_path.read_text(encoding="utf-8"))
    old = json.loads(old_path.read_text(encoding="utf-8")) if old_path else None
    qa = "PASS" if res.status == "passed" else f"FAIL ({res.error[:120]})"
    text = report(row, new, rows, qa, slot, date)
    out = WORK / "brain-demo"
    out.mkdir(parents=True, exist_ok=True)
    img = sheet(old, new, res.mp4, out / "before_after.jpg", old_mp4)
    print(text, flush=True)
    if telegram and notify.configured():
        chat = os.environ["TELEGRAM_CHAT_ID"].strip()
        if res.mp4 and res.mp4.exists():
            notify._ok(notify._call("sendVideo", {"chat_id": chat, "supports_streaming": "true",
                                                  "caption": f"🧠 TEST: Content brain - {new['post']['title']}"[:1000]},
                                    {"video": (res.mp4.name, res.mp4)}), "brain demo video")
        notify._ok(notify._call("sendPhoto", {"chat_id": chat, "caption": "Before/after: same topic, purana writer vs content brain"},
                                {"photo": (img.name, img)}), "brain demo sheet")
        notify._ok(notify._call("sendMessage", {"chat_id": chat, "text": text[:4000]}), "brain demo report")
    return 0 if res.status == "passed" else 1
