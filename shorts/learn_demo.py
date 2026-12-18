"""Learning loop TEST (Phase 4): a SAMPLE Insights screenshot (clearly marked, made-up numbers) is read by
Gemini, the numbers are checked against the ones drawn into it, sample stats for a month of reels are
turned into weights and next week's plan, and the screenshot, a before/after sheet and the TEST report go
to Telegram. Nothing is saved: the real inbox, data/ and content/weights.json are not touched.

    python -m shorts learn --demo --telegram
"""
from __future__ import annotations

import copy
import datetime as dt
import os
import random

from . import brain, learn, notify
from .util import FONTS, WORK, log

SERIES_COL = {"AI Myth vs Fact": (235, 95, 95), "How It Works in 30s": (70, 200, 230), "Scam Alert": (255, 196, 70),
              "Tech You Use Daily": (90, 220, 140), "AI News Explained": (170, 130, 255)}


def _font(name: str, size: int):
    from PIL import ImageFont
    return ImageFont.truetype(str(FONTS / name), size)


def _k(v: float) -> str:
    return f"{v / 1e3:.1f}K" if v >= 1000 else str(int(v))


def sample_rows(index: list[dict]) -> list[dict]:
    """Six reels with made-up numbers, captioned with real recent post titles."""
    rnd = random.Random(7)
    picks = sorted(index, key=lambda s: s["date"], reverse=True)[:6]
    rows = []
    for i, s in enumerate(picks):
        views = [12400, 8300, 5100, 3600, 2200, 1400][i] + rnd.randint(0, 90)
        rows.append({"caption": s["title"][:60], "posted": f"Dec {16 - i}", "views": float(views),
                     "avg_watch_s": float([11, 9, 8, 7, 6, 5][i]), "likes": float(views // 40),
                     "comments": float(max(1, views // 600)), "shares": float(max(1, views // 300))})
    return rows


def sample_screenshot(rows: list[dict], path) -> None:
    """A generic insights-style list (no logos), stamped SAMPLE so it is never taken for real numbers."""
    from PIL import Image, ImageDraw
    W, H = 1080, 2160
    im = Image.new("RGB", (W, H), (24, 25, 28))
    d = ImageDraw.Draw(im)
    d.text((60, 70), "Reels insights", font=_font("Montserrat-Bold.ttf", 58), fill=(235, 235, 240))
    d.text((60, 150), "Last 7 days", font=_font("Poppins-SemiBold.ttf", 36), fill=(160, 160, 170))
    d.rounded_rectangle([600, 60, 1020, 170], 18, fill=(200, 40, 40))
    d.text((630, 78), "SAMPLE · TEST", font=_font("Montserrat-Black.ttf", 40), fill=(255, 255, 255))
    d.text((630, 128), "made-up numbers", font=_font("Poppins-SemiBold.ttf", 28), fill=(255, 230, 230))
    y = 260
    for r in rows:
        d.rounded_rectangle([40, y, W - 40, y + 300], 26, fill=(36, 37, 42))
        d.rounded_rectangle([70, y + 30, 230, y + 270], 16, fill=(60, 62, 70))
        d.text((262, y + 34), r["caption"][:34], font=_font("Poppins-SemiBold.ttf", 34), fill=(235, 235, 240))
        d.text((262, y + 84), f"Posted {r['posted']}", font=_font("Poppins-SemiBold.ttf", 28), fill=(150, 150, 160))
        stats = [("Views", _k(r["views"])), ("Avg. watch time", f"0:{int(r['avg_watch_s']):02d}"),
                 ("Reactions", _k(r["likes"])), ("Comments", _k(r["comments"])), ("Shares", _k(r["shares"]))]
        for j, (label, val) in enumerate(stats):
            x = 262 + (j % 3) * 250
            yy = y + 140 + (j // 3) * 76
            d.text((x, yy), val, font=_font("Montserrat-Bold.ttf", 36), fill=(255, 255, 255))
            d.text((x, yy + 42), label, font=_font("Poppins-SemiBold.ttf", 22), fill=(150, 150, 160))
        y += 320
    im.save(path, quality=90)


def accuracy(planted: list[dict], got: dict) -> tuple[int, int, int]:
    """(reels found, numbers right, numbers checked)."""
    found = right = total = 0
    for p in planted:
        g = next((r for r in got.get("reels", []) if brain.similarity(r["caption"], p["caption"]) >= 0.5), None)
        found += g is not None
        for k in ("views", "avg_watch_s", "likes", "comments", "shares"):
            total += 1
            if g is not None and g.get(k) is not None:
                tol = max(1.0, 0.051 * p[k]) if p[k] >= 1000 else 0.5     # "12.4K" shows 12,400 +- 50
                right += abs(g[k] - p[k]) <= tol
    return found, right, total


def sample_history(index: list[dict]) -> tuple[list[dict], list[dict]]:
    """A month of made-up stats over sample scripts: Scam Alert and number hooks do best, AI News least,
    the 8 PM slot best. Returns (stats rows, an index of sample scripts)."""
    rnd = random.Random(11)
    base = [s for s in index][:24] or index
    fake, rows = [], []
    lift = {"Scam Alert": 1.9, "How It Works in 30s": 1.25, "AI Myth vs Fact": 1.0, "Tech You Use Daily": 0.85,
            "AI News Explained": 0.6}
    today = learn.today_ist()
    for i in range(24):
        s = copy.deepcopy(base[i % len(base)])
        series = brain.SERIES[i % 5]
        slot = (i % 3) + 1
        hook = (f"{rnd.randint(2, 9)} out of 10 people fall for this" if i % 2 == 0 else "Why does your phone do this?")
        s["slug"] = f"sample-{i:02d}"
        s["spec"] = {"slug": s["slug"], "title": s["title"], "series": series, "beats": [{"say": hook}],
                     "generated": {"slot": {"slot": slot}, "brain": {"hook": hook, "source": "evergreen" if i % 3 else "trending"},
                                   "video": {"duration": 28 + (i % 5), "mood": "tense" if series == "Scam Alert" else "curious"}}}
        fake.append(s)
        views = 1500 * lift[series] * (1.35 if hook[0].isdigit() else 0.9) * (1.3 if slot == 3 else 1.0) * rnd.uniform(0.75, 1.3)
        rows.append({"seen": (today - dt.timedelta(days=rnd.randint(0, 20))).isoformat(), "slug": s["slug"], "caption": s["title"],
                     "posted": "", "views": f"{int(views)}", "avg_watch_s": f"{rnd.uniform(6, 12):.1f}",
                     "shares": f"{int(views / rnd.uniform(150, 400))}", "screen": "sample", "msg": "sample",
                     **{k: "" for k in ("reach", "watch_time_s", "likes", "comments", "saves", "follows")}})
    return rows, fake


def sheet(new: dict, path) -> None:
    """Before/after: this week's series calendar vs the learned one, and the weights behind it."""
    from PIL import Image, ImageDraw
    W, H = 1640, 1220
    im = Image.new("RGB", (W, H), (14, 14, 20))
    d = ImageDraw.Draw(im)
    big, mid, small = _font("Montserrat-Black.ttf", 44), _font("Montserrat-Bold.ttf", 28), _font("Poppins-SemiBold.ttf", 22)
    d.text((40, 30), "LEARNING LOOP: PEHLE vs AB  (TEST, sample numbers)", font=big, fill=(255, 210, 90))

    def grid(x0: int, y0: int, title: str, week: dict) -> None:
        d.text((x0, y0), title, font=mid, fill=(220, 220, 230))
        for j, day in enumerate(brain._DAYS):
            d.text((x0, y0 + 60 + j * 62), day, font=small, fill=(160, 160, 170))
            for k, s in enumerate(week.get(day, [])):
                x = x0 + 70 + k * 220
                yy = y0 + 50 + j * 62
                d.rounded_rectangle([x, yy, x + 208, yy + 50], 10, fill=SERIES_COL.get(s, (90, 90, 90)))
                d.text((x + 10, yy + 12), learn._short(s)[:16], font=small, fill=(15, 15, 20))
        for k, t in enumerate(("8 AM ET", "12 PM ET", "8 PM ET")):
            d.text((x0 + 80 + k * 220, y0 + 50 + 7 * 62 + 6), t, font=small, fill=(140, 140, 150))
    grid(40, 110, "PEHLE: fixed calendar", brain.calendar(use_learned=False)["week"])
    grid(820, 110, "AB: seekha hua calendar", new.get("week") or {})

    def bars(x0: int, y0: int, title: str, w: dict, names: dict | None = None) -> None:
        d.text((x0, y0), title, font=mid, fill=(220, 220, 230))
        lx, scale = x0 + 210, 220                       # bars start at 0.6x; the grey line marks 1.00x
        one = lx + int(scale * 0.4 / 0.8)
        d.line([(one, y0 + 46), (one, y0 + 50 + max(1, len(w)) * 44)], fill=(90, 90, 100), width=2)
        for j, (k, v) in enumerate(sorted(w.items(), key=lambda x: -x[1])):
            yy = y0 + 50 + j * 44
            label = (names or {}).get(k, k)
            d.text((x0, yy), str(label)[:17], font=small, fill=(200, 200, 210))
            bw = int(scale * (v - 0.6) / 0.8)
            col = (90, 220, 140) if v >= 1.0 else (235, 95, 95)
            d.rectangle([lx, yy + 4, lx + max(4, bw), yy + 30], fill=col)
            d.text((lx + max(4, bw) + 8, yy + 2), f"{v:.2f}x", font=small, fill=(230, 230, 235))
    names = {s: learn._short(s) for s in brain.SERIES}
    bars(40, 720, "Series (1.00 = average)", new.get("series") or {}, names)
    bars(600, 720, "Posting time", {f"{['8 AM', '12 PM', '8 PM'][int(k) - 1]} ET": v for k, v in (new.get("slot") or {}).items()})
    bars(1160, 720, "Hook style", new.get("hook_style") or {})
    d.text((40, 1060), "Better series get more slots (max 6/week); every series keeps at least 3 so it keeps being tested.",
           font=small, fill=(170, 170, 180))
    d.text((40, 1100), "The day's strongest series goes to the best posting time. Topic scores and hook choice use the same weights.",
           font=small, fill=(170, 170, 180))
    d.text((40, 1140), "Real numbers come from YOUR screenshots sent to the bot; this sheet uses sample numbers.",
           font=small, fill=(255, 160, 160))
    im.save(path, quality=90)


def run(telegram: bool = False) -> int:
    out = WORK / "learn-demo"
    out.mkdir(parents=True, exist_ok=True)
    index = learn.spec_index()
    if not index:
        log.error("learn-demo: no scripts in specs/")
        return 2
    planted = sample_rows(index)
    shot = out / "sample_insights.jpg"
    sample_screenshot(planted, shot)
    got, err = {}, ""
    try:
        got = learn.extract(shot.read_bytes())
    except Exception as e:  # noqa: BLE001 - reported below
        err = f"{type(e).__name__}: {str(e)[:200]}"
        log.error(f"learn-demo: Gemini could not read the sample ({err})")
    found, right, total = accuracy(planted, got)
    matched = sum(bool(learn.match(r["caption"], index)) for r in got.get("reels", []))
    rows, fake = sample_history(index)
    new = learn.compute(rows, fake)
    old = {}
    img = out / "learning_sheet.jpg"
    sheet(new, img)
    text = learn.report(rows, [{"seen": learn.today_ist().isoformat(), "followers": "1240", "followers_change": "86"}],
                        fake, new, old, test=True)
    read = ("🧪 TEST: Learning loop (Phase 4) — screenshot padhna\n"
            + (f"Gemini ne sample screenshot se {found}/{len(planted)} reels aur {right}/{total} numbers sahi padhe; "
               f"{matched} reels hamari scripts se match hue (title se).") if not err else f"Gemini sample nahi padh paya: {err}")
    print(read, "\n\n", text, flush=True)
    ok = not err and found >= len(planted) - 1 and right >= 0.85 * total and new.get("ready")
    if telegram and notify.configured():
        chat = os.environ["TELEGRAM_CHAT_ID"].strip()
        notify._ok(notify._call("sendPhoto", {"chat_id": chat, "caption": "🧪 TEST: sample Insights screenshot (numbers asli nahi)"},
                                {"photo": (shot.name, shot)}), "learn demo screenshot")
        notify._ok(notify._call("sendMessage", {"chat_id": chat, "text": read}), "learn demo reading")
        notify._ok(notify._call("sendPhoto", {"chat_id": chat, "caption": "Before/after: calendar aur weights (sample numbers)"},
                                {"photo": (img.name, img)}), "learn demo sheet")
        notify._ok(notify._call("sendMessage", {"chat_id": chat, "text": text}), "learn demo report")
    log.info(f"learn-demo: read {found}/{len(planted)} reels, {right}/{total} numbers; weights ready={new.get('ready')}")
    return 0 if ok else 1

