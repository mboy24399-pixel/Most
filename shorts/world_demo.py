"""Phase 5 TEST sheets, sent to Telegram before the merge.

1. Before/after: the demo script's key moments drawn by the old 2D engine (top row) and by the new 3D World
   Engine (bottom row), at the same moments.
2. Variety: the same moments in six different 3D worlds, as the variety engine would pick them for six
   videos in a row, so you can see no two look alike.
Frames come from the real engine in headless Chrome with made-up voice timing (no voice needed).
"""
from __future__ import annotations

import asyncio
import base64
import io
import json
import os
from pathlib import Path

from . import motion, notify, variety
from .spec import load_spec
from .util import FONTS, ROOT, WORK, log
from .writer import series_preset, style_for


def _frames(tl: dict, times: list[float]) -> tuple[list, dict]:
    from PIL import Image
    from playwright.async_api import async_playwright

    async def go():
        with motion._Server() as url:
            async with async_playwright() as p:
                b = await motion._launch(p)
                try:
                    page, info, _ = await motion._open(b, url, motion._with_base(tl, url))
                    out = []
                    for t in times:
                        data = await page.evaluate("i => MOTION.frame(i)", int(round(t * float(info.get("fps") or 30))))
                        out.append(Image.open(io.BytesIO(base64.b64decode(data.split(",", 1)[1]))).convert("RGB"))
                    return out, info
                finally:
                    await b.close()
    return asyncio.run(asyncio.wait_for(go(), 900))


def _font(size: int):
    from PIL import ImageFont
    for f in ("Poppins-Bold.ttf", "Montserrat-Bold.ttf", "DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(str(FONTS / f), size)
        except OSError:
            continue
    return ImageFont.load_default()


def _sheet(rows: list[tuple[str, list]], heads: list[str], out: Path, cw: int = 240, title: str = "") -> Path:
    """rows of (label, images); one column per moment, with a heading over each column."""
    from PIL import Image, ImageDraw
    ch = int(cw * 16 / 9)
    lw, top, gap = 0, (70 if title else 0) + 44, 10
    lab_h = 40
    W = len(heads) * (cw + gap) + gap
    H = top + len(rows) * (ch + lab_h + gap) + gap
    S = Image.new("RGB", (W, H), (14, 16, 22))
    d = ImageDraw.Draw(S)
    if title:
        d.text((W // 2, 34), title, fill=(255, 255, 255), font=_font(30), anchor="mm")
    for j, h in enumerate(heads):
        d.text((gap + j * (cw + gap) + cw // 2, top - 22), h, fill=(170, 180, 200), font=_font(18), anchor="mm")
    for i, (label, ims) in enumerate(rows):
        y = top + i * (ch + lab_h + gap)
        d.text((W // 2, y + lab_h // 2), label, fill=(255, 214, 90), font=_font(24), anchor="mm")
        for j, im in enumerate(ims):
            S.paste(im.resize((cw, ch)), (gap + j * (cw + gap), y + lab_h))
    S.save(out, quality=88)
    return out


def _demo_spec():
    raw = json.loads((ROOT / "motion" / "demo.json").read_text())
    series = raw.get("series", "")
    preset = series_preset(series) or "plum-coral"
    raw["style"] = style_for(preset, series)
    raw["slug"] = f"motion-demo-{preset}"
    return load_spec(raw)


def run(telegram: bool = False) -> int:
    spec = _demo_spec()
    out = WORK / "world-sheets"
    out.mkdir(parents=True, exist_ok=True)
    # the demo video's own world (chosen by the motion-demo step), else a fresh pick
    world = variety.for_video(spec.slug, WORK / spec.slug) or variety.pick(spec.slug, history=[], seed=1)
    tl2d = motion.synthetic_timeline(spec, world=None)
    picks = [0, 1, 3, 5, 6, 8]
    times = [round(b["span"][0] + 0.78 * (b["span"][1] - b["span"][0]), 2) for k, b in enumerate(tl2d["beats"]) if k in picks]
    heads = [f"beat {k + 1}: {spec.beats[k].card.get('type')}" for k in picks if k < len(spec.beats)]
    log.info(f"world sheets: 2D engine vs the {world['name']} world at {times}")
    before, _ = _frames(tl2d, times)
    after, info = _frames(motion.synthetic_timeline(spec, world=world), times)
    if not info.get("world"):
        log.error(f"world sheets: the 3D world did not start ({info.get('worldError')})")
        return 1
    ba = _sheet([("PEHLE: purana 2D engine", before), (f"AB: naya 3D world ({world['name']} / {world['palette']})", after)],
                heads, out / "before_after.jpg", title="Same script, same moments: 2D (upar) vs 3D (neeche)")
    # six videos in a row: what the variety engine picks when each one remembers the ones before
    hist: list[dict] = []
    rows = []
    vtimes = [times[0], times[2], times[4]]
    for i in range(6):
        cfg = variety.pick(f"{spec.slug}-{i}", history=hist, seed=101 + i)
        hist.append({"slug": f"v{i}", "world": cfg["name"], **{k: cfg[k] for k in ("palette", "finish", "camera", "cuts", "entrance", "path", "font", "screen")}})
        ims, inf = _frames(motion.synthetic_timeline(spec, world=cfg), vtimes)
        rows.append((f"video {i + 1}: {cfg['name']} / {cfg['palette']} / {cfg['camera']} camera", ims))
        log.info(f"world sheets: video {i + 1} -> {cfg['name']} / {cfg['palette']} / {cfg['finish']} / {cfg['camera']}")
    # two sheets of three videos each keep the images readable on a phone
    vs = [_sheet(rows[k:k + 3], [heads[0], heads[2], heads[4]], out / f"variety_{k // 3 + 1}.jpg", cw=220,
                 title="6 videos, 6 alag 3D worlds (same script)") for k in (0, 3)]
    log.info(f"world sheets: {ba}, {vs[0]}, {vs[1]}")
    if telegram and notify.configured():
        chat = os.environ["TELEGRAM_CHAT_ID"].strip()
        caps = ["📸 PEHLE vs AB: upar purana 2D, neeche naya 3D world (same script, same moments).",
                "🎨 Variety 1/2: har video ki alag 3D duniya, alag rang, alag camera.",
                "🎨 Variety 2/2: 6 videos lagataar, koi bhi same nahi dikhta."]
        for path, cap in zip([ba] + vs, caps):
            notify._ok(notify._call("sendPhoto", {"chat_id": chat, "caption": cap}, {"photo": (path.name, path)}), path.name)
    return 0
