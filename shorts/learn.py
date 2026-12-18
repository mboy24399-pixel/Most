"""Learning loop (Phase 4): the page's own Facebook Insights teach the content brain what works.

Send Insights screenshots (the Reels list or a single reel's insights, any period) to your Telegram bot.
Every few hours the `learn` workflow reads new screenshots (Gemini reads the numbers), matches each reel
to the script that made it, and keeps the numbers in data/reel_stats.csv. From the matched reels it works
out what does better than the page's average (series, posting slot, hook style, topic source, music mood,
length) and writes content/weights.json. The content brain uses those weights for topic scores, hook
choice and next week's series calendar. Every Sunday a short Hinglish report goes to Telegram; send
"report" to the bot to get one sooner.

Telegram keeps a bot's unread messages for 24 hours only, so the inbox is read every 3 hours. Only
messages from TELEGRAM_CHAT_ID are read. Screenshots are never stored; only the numbers are.
LEARN=off keeps the weights out of the content brain (the inbox still collects numbers).
"""
from __future__ import annotations

import base64
import csv
import datetime as dt
import json
import math
import os
import re
import urllib.request
from pathlib import Path

from . import brain, notify
from .util import ROOT, SPECS, log, write_json

DATA = ROOT / "data"
STATS = DATA / "reel_stats.csv"
PAGE = DATA / "page_stats.csv"
WEIGHTS = ROOT / "content" / "weights.json"
OFFSET = ROOT / "state" / "telegram_offset.txt"
LAST_REPORT = ROOT / "state" / "last_report.txt"
FIELDS = ["seen", "slug", "caption", "posted", "views", "reach", "avg_watch_s", "watch_time_s", "likes", "comments",
          "shares", "saves", "follows", "screen", "msg"]
PAGE_FIELDS = ["seen", "period", "followers", "followers_change", "reach", "views", "msg"]
NUMS = ["views", "reach", "avg_watch_s", "watch_time_s", "likes", "comments", "shares", "saves", "follows"]
MIN_REELS = 6                    # matched reels with views before any weight moves away from 1.0
FEATURES = ["series", "slot", "hook_style", "source", "mood", "length"]


def enabled() -> bool:
    return os.environ.get("LEARN", "on").strip().lower() not in ("0", "off", "no", "false")


def today_ist() -> dt.date:
    return brain._date(None)


# --------------------------------------------------------------------------- Telegram inbox
def _owner() -> str:
    return os.environ.get("TELEGRAM_CHAT_ID", "").strip()


def read_offset() -> int:
    try:
        return int(OFFSET.read_text().split()[0])
    except (OSError, ValueError, IndexError):
        return 0


def inbox() -> dict:
    """New messages from the owner: screenshots (photos or image files) and commands. Other chats are
    ignored. Returns {"images": [(message_id, file_id, mime, update_id, age_hours)], "commands": [...],
    "next_offset": n}."""
    offset = read_offset()
    resp = notify._call("getUpdates", {"offset": offset, "timeout": 0, "limit": 100,
                                       "allowed_updates": json.dumps(["message"])})
    if not resp.get("ok"):
        log.warning(f"learn: Telegram inbox not read ({resp.get('error_code', '')} {resp.get('description', '')})")
        return {"images": [], "commands": [], "next_offset": offset}
    images, commands, last = [], [], offset - 1
    for u in resp.get("result", []):
        uid = int(u.get("update_id", last))
        last = max(last, uid)
        m = u.get("message") or {}
        if str((m.get("chat") or {}).get("id", "")) != _owner():
            continue
        age_h = (dt.datetime.now(dt.timezone.utc).timestamp() - float(m.get("date") or 0)) / 3600
        if m.get("photo"):
            images.append((m.get("message_id"), m["photo"][-1]["file_id"], "image/jpeg", uid, age_h))
        elif str((m.get("document") or {}).get("mime_type", "")).startswith("image/"):
            images.append((m.get("message_id"), m["document"]["file_id"], m["document"]["mime_type"], uid, age_h))
        text = str(m.get("text") or "").strip().lower().lstrip("/")
        if text.startswith(("report", "riport", "reprt")):
            commands.append("report")
    return {"images": images, "commands": commands, "next_offset": last + 1}


def confirm(offset: int) -> None:
    """Tell Telegram the messages before `offset` are handled (they are not returned again)."""
    if offset > read_offset():
        notify._call("getUpdates", {"offset": offset, "timeout": 0, "limit": 1})
        OFFSET.parent.mkdir(parents=True, exist_ok=True)
        OFFSET.write_text(f"{offset}\n")


def download(file_id: str) -> bytes | None:
    resp = notify._call("getFile", {"file_id": file_id})
    path = (resp.get("result") or {}).get("file_path") if resp.get("ok") else None
    if not path:
        return None
    token = os.environ["TELEGRAM_BOT_TOKEN"].strip()
    try:                                       # the address holds the token: never logged
        with urllib.request.urlopen(f"{notify.API}/file/bot{token}/{path}", timeout=60) as r:
            return r.read()
    except OSError as e:
        log.warning(f"learn: screenshot download failed ({type(e).__name__})")
        return None


# --------------------------------------------------------------------------- reading a screenshot
EXTRACT_SYSTEM = """You read screenshots of Facebook (Meta) Insights for one Facebook Page: the Reels list, \
one reel's insights, or the page overview. Return one JSON object:
{"screen": "reels_list" | "reel_detail" | "page_overview" | "other",
 "period": "the date range shown, as text, or empty",
 "reels": [{"caption": "the first words of the reel's caption or title, exactly as shown (max 80 characters)",
            "posted": "the date the reel was posted as shown (e.g. 'Dec 14' or '14 December 2026'), or empty",
            "views": int or null, "reach": int or null, "avg_watch_s": number or null, "watch_time_s": number or null,
            "likes": int or null, "comments": int or null, "shares": int or null, "saves": int or null,
            "follows": int or null}],
 "page": {"followers": int or null, "followers_change": int or null, "reach": int or null, "views": int or null}}

Rules
- Copy numbers exactly. "1.2K" = 1200, "3.4M" = 3400000, "1,234" = 1234.
- Times are seconds: "0:09", "9s" and "9 sec" are 9; "1:05" is 65; "2m 10s" is 130. avg_watch_s is the
  average watch time per view; watch_time_s is the total watch time.
- views means plays or views, not reach. likes means reactions (all kinds).
- Never guess. A number that is not visible is null. A caption that is not visible is "".
- One entry per reel; do not list a reel twice. A screenshot that is not Facebook or Meta insights is
  {"screen": "other", "period": "", "reels": [], "page": {}}."""


def _num(v) -> float | None:
    """'1.2K' -> 1200, '3,456' -> 3456, '0:09' -> 9; None when it is not a number."""
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v) if math.isfinite(v) else None
    s = str(v).strip().lower().replace(",", "").replace(" ", "")
    if not s or s in ("null", "none", "-", "—", "n/a"):
        return None
    m = re.fullmatch(r"(\d+):(\d{1,2})", s)
    if m:
        return float(int(m.group(1)) * 60 + int(m.group(2)))
    m = re.fullmatch(r"(\d+)m(?:in)?(\d+(?:\.\d+)?)s(?:ec)?", s)          # 2m 10s (a bare "3.4M" is millions)
    if m:
        return float(m.group(1)) * 60 + float(m.group(2))
    m = re.fullmatch(r"(\d+(?:\.\d+)?)(s|sec|secs|seconds?|min|mins|minutes?)", s)
    if m:
        return float(m.group(1)) * (60 if m.group(2).startswith("min") else 1)
    m = re.fullmatch(r"(\d+(?:\.\d+)?)([km]?)", s)
    if m:
        return float(m.group(1)) * {"": 1, "k": 1e3, "m": 1e6}[m.group(2)]
    return None


def clean(data: dict) -> dict:
    out = {"screen": str(data.get("screen") or "other"), "period": str(data.get("period") or "")[:80], "reels": [], "page": {}}
    seen = set()
    for r in data.get("reels") or []:
        if not isinstance(r, dict):
            continue
        cap = " ".join(str(r.get("caption") or "").split())[:80]
        row = {"caption": cap, "posted": str(r.get("posted") or "")[:40]}
        for k in NUMS:
            row[k] = _num(r.get(k))
        key = (cap.lower(), row["posted"])
        if (cap or row["views"]) and key not in seen:
            seen.add(key)
            out["reels"].append(row)
    page = data.get("page") or {}
    if isinstance(page, dict):
        out["page"] = {k: _num(page.get(k)) for k in ("followers", "followers_change", "reach", "views")}
    return out


def extract(image: bytes, mime: str = "image/jpeg") -> dict:
    """The numbers on one Insights screenshot, read by Gemini (vision)."""
    from . import writer
    contents = [{"role": "user", "parts": [
        {"text": "Read this Insights screenshot and return the JSON object."},
        {"inlineData": {"mimeType": mime, "data": base64.b64encode(image).decode("ascii")}}]}]
    text, _, model, finish = writer._gemini_generate(EXTRACT_SYSTEM, contents, temperature=0.1)
    if finish in ("SAFETY", "PROHIBITED_CONTENT", "RECITATION", "BLOCKLIST"):
        raise RuntimeError(f"Gemini declined the screenshot ({finish})")
    return clean(writer._json_from(text))


# --------------------------------------------------------------------------- the scripts behind the reels
def spec_index() -> list[dict]:
    out = []
    for p in sorted(SPECS.glob("*.json")):
        if p.name.startswith(("brain-demo-", "audio-demo-")):
            continue
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        post = d.get("post") or {}
        gen = d.get("generated") or {}
        text = " ".join([str(post.get("title") or ""), str(d.get("title") or "")])
        out.append({"slug": d.get("slug") or p.stem, "title": post.get("title") or d.get("title") or p.stem,
                    "words": brain._words(text), "more": brain._words(str(post.get("description") or "")),
                    "spec": d, "date": ((gen.get("slot") or {}).get("date") or str(gen.get("at", ""))[:10]).replace("-", "")})
    return out


def match(caption: str, index: list[dict]) -> str:
    """The slug whose post title (or description) the visible caption belongs to; "" when unsure."""
    cw = brain._words(caption)
    if len(cw) < 2:
        return ""
    scored = []
    for s in index:
        hit = len(cw & s["words"]) + 0.5 * len((cw - s["words"]) & s["more"])
        scored.append((hit / len(cw), s["slug"]))
    scored.sort(reverse=True)
    if not scored or scored[0][0] < 0.6:
        return ""
    if len(scored) > 1 and scored[1][0] >= scored[0][0] - 0.05:   # two scripts fit equally well: unsure
        return ""
    return scored[0][1]


# --------------------------------------------------------------------------- the numbers on disk
def load(path: Path, fields: list[str]) -> list[dict]:
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as f:
        return [{k: r.get(k, "") or "" for k in fields} for r in csv.DictReader(f)]


def save(rows: list[dict], path: Path, fields: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def _fmt(v: float | None) -> str:
    if v is None:
        return ""
    return str(int(v)) if float(v).is_integer() else f"{v:.2f}"


def add(rows: list[dict], page_rows: list[dict], shot: dict, index: list[dict], seen: str, msg: str) -> tuple[int, int]:
    """Store one screenshot's numbers; a reel seen again the same day keeps its highest numbers.
    Returns (reels read, reels matched to a script)."""
    n = matched = 0
    for r in shot["reels"]:
        slug = match(r["caption"], index)
        n += 1
        matched += bool(slug)
        key = slug or r["caption"].lower()
        same = next((x for x in rows if x["seen"] == seen and (x["slug"] or x["caption"].lower()) == key), None)
        new = {"seen": seen, "slug": slug, "caption": r["caption"], "posted": r["posted"], "screen": shot["screen"], "msg": msg,
               **{k: _fmt(r.get(k)) for k in NUMS}}
        if same:
            for k in NUMS:
                a, b = _num(same.get(k)), r.get(k)
                if b is not None and (a is None or b > a):
                    same[k] = _fmt(b)
        else:
            rows.append(new)
    p = shot.get("page") or {}
    if any(v is not None for v in p.values()):
        page_rows.append({"seen": seen, "period": shot.get("period", ""), "msg": msg, **{k: _fmt(p.get(k)) for k in PAGE_FIELDS[2:6]}})
    return n, matched


# --------------------------------------------------------------------------- what works
_NUM_WORDS = re.compile(r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|fifty|hundred|"
                        r"thousand|million|billion|half|percent)\b", re.I)


def hook_style(text: str) -> str:
    t = str(text or "").strip()
    if not t:
        return ""
    if _NUM_WORDS.search(t):
        return "number"
    if t.endswith("?"):
        return "question"
    if re.match(r"(you|your|you're)\b", t, re.I):
        return "you"
    if re.search(r"\b(myth|actually|wrong|lie|truth|not|never|isn't|doesn't)\b", t, re.I):
        return "myth"
    return "statement"


def features(spec: dict) -> dict:
    gen = spec.get("generated") or {}
    b = gen.get("brain") or {}
    video = gen.get("video") or {}
    hook = b.get("hook") or (spec.get("beats") or [{}])[0].get("say", "")
    dur = _num(video.get("duration"))
    src = str(b.get("source") or "")
    return {"series": str(spec.get("series") or ""), "slot": str((gen.get("slot") or {}).get("slot") or ""),
            "hook_style": hook_style(re.sub(r"\[([^\]|]*)\|([^\]]*)\]", r"\2", hook).replace("*", "")),
            "source": "trending" if src.startswith("trending") else src,
            "mood": str(video.get("mood") or ""),
            "length": "" if dur is None else ("short" if dur < 25 else "medium" if dur <= 32 else "long")}


def latest(rows: list[dict]) -> dict[str, dict]:
    """Per matched reel, the observation with the most views."""
    best: dict[str, dict] = {}
    for r in rows:
        if not r.get("slug") or _num(r.get("views")) is None:
            continue
        cur = best.get(r["slug"])
        if cur is None or (_num(r["views"]) or 0) > (_num(cur["views"]) or 0):
            best[r["slug"]] = r
    return best


def _z(vals: list[float | None]) -> list[float]:
    xs = [v for v in vals if v is not None]
    if len(xs) < 3:
        return [0.0] * len(vals)
    m = sum(xs) / len(xs)
    sd = (sum((x - m) ** 2 for x in xs) / len(xs)) ** 0.5 or 1.0
    return [0.0 if v is None else (v - m) / sd for v in vals]


def performance(reels: list[dict], specs: dict[str, dict]) -> list[tuple[str, float]]:
    """(slug, index): mostly views (log), then how much of the video people watched, then shares."""
    slugs = list(reels)
    views = [math.log10((_num(reels[s]["views"]) or 0) + 1) for s in slugs]
    ratio, share = [], []
    for s in slugs:
        r = reels[s]
        dur = _num(((specs.get(s) or {}).get("generated") or {}).get("video", {}).get("duration")) or 30.0
        aw = _num(r.get("avg_watch_s"))
        ratio.append(None if aw is None else min(1.5, aw / dur))
        v, sh = _num(r.get("views")), _num(r.get("shares"))
        share.append(None if not v or sh is None else sh / v)
    zv, zr, zs = _z(views), _z(ratio), _z(share)
    wr = 0.3 if any(x is not None for x in ratio) else 0.0
    ws = 0.1 if any(x is not None for x in share) else 0.0
    wv = 1.0 - wr - ws
    return [(s, wv * a + wr * b + ws * c) for s, a, b, c in zip(slugs, zv, zr, zs)]


def _weight(vals: list[float]) -> float:
    """exp(0.35 x mean index), pulled towards 1.0 when there are few reels, kept within 0.7-1.4."""
    if not vals:
        return 1.0
    raw = math.exp(0.35 * sum(vals) / len(vals))
    n = len(vals)
    return round(max(0.7, min(1.4, 1 + (raw - 1) * n / (n + 4))), 3)


def plan_week(series_w: dict[str, float], slot_w: dict[str, float] | None = None) -> dict[str, list[str]]:
    """21 slots: every series keeps at least 3 (so each keeps being tested), the better ones get up to 6.
    Each day has 3 different series; the day's strongest series goes to the best posting slot."""
    names = list(brain.SERIES)
    w = {s: float(series_w.get(s, 1.0)) for s in names}
    counts = {s: 3 for s in names}
    extra = 21 - sum(counts.values())
    lo = min(w.values())
    share = {s: (w[s] - lo) + 0.05 for s in names}
    while extra > 0:
        s = max((x for x in names if counts[x] < 6), key=lambda x: (share[x] / counts[x], w[x]))
        counts[s] += 1
        extra -= 1
    left = dict(counts)
    order_slots = sorted(["1", "2", "3"], key=lambda k: -float((slot_w or {}).get(k, 1.0)))
    week = {}
    for i, day in enumerate(brain._DAYS):
        pick = sorted(names, key=lambda s: (-left[s], -w[s], (names.index(s) + i) % 5))[:3]
        for s in pick:
            left[s] -= 1
        ranked = sorted(pick, key=lambda s: -w[s])
        slots = [""] * 3
        for s, k in zip(ranked, order_slots):
            slots[int(k) - 1] = s
        week[day] = slots
    return week


def compute(rows: list[dict], index: list[dict], today: dt.date | None = None) -> dict:
    """content/weights.json from the stored numbers."""
    today = today or today_ist()
    specs = {s["slug"]: s["spec"] for s in index}
    reels = {k: v for k, v in latest(rows).items() if k in specs}
    n = len(reels)
    out = {"updated": today.isoformat(), "n_reels": n, "ready": n >= MIN_REELS,
           **{f: {} for f in FEATURES}, "top": [], "bottom": []}
    if not reels:
        return out
    perf = performance(reels, specs)
    feats = {s: features(specs[s]) for s in reels}
    if out["ready"]:
        for f in FEATURES:
            groups: dict[str, list[float]] = {}
            for s, idx in perf:
                v = feats[s][f]
                if v:
                    groups.setdefault(v, []).append(idx)
            out[f] = {k: _weight(v) for k, v in sorted(groups.items())}
        out["week"] = plan_week(out["series"], out["slot"])
    ranked = sorted(perf, key=lambda x: -x[1])
    out["top"] = [s for s, _ in ranked[:3]]
    out["bottom"] = [s for s, _ in ranked[-2:]] if n >= 5 else []
    return out


def load_weights() -> dict:
    try:
        return json.loads(WEIGHTS.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


# --------------------------------------------------------------------------- the weekly report
def _k(v) -> str:
    x = _num(v)
    if x is None:
        return "-"
    return f"{x / 1e6:.1f}M" if x >= 1e6 else f"{x / 1e3:.1f}K" if x >= 1e3 else f"{int(x)}"


def _short(series: str) -> str:
    return {"AI Myth vs Fact": "Myth vs Fact", "How It Works in 30s": "How It Works", "Scam Alert": "Scam Alert",
            "Tech You Use Daily": "Tech Daily", "AI News Explained": "AI News"}.get(series, series or "-")


def report(rows: list[dict], page_rows: list[dict], index: list[dict], new: dict, old: dict,
           today: dt.date | None = None, test: bool = False) -> str:
    today = today or today_ist()
    start = today - dt.timedelta(days=6)
    specs = {s["slug"]: s for s in index}
    week_rows = [r for r in rows if r["seen"] >= start.isoformat()]
    reels = latest(rows)
    lines = [("🧪 TEST (sample numbers, asli nahi) - " if test else "") + f"📊 Weekly report: {start:%d %b} - {today:%d %b}", ""]
    lines.append(f"Is hafte screenshots se {len(week_rows)} reel entries padhi; ab tak {new.get('n_reels', 0)} reels "
                 f"hamari scripts se match hui.")
    if not reels:
        lines += ["", "Abhi koi numbers nahi hain. Facebook Insights > Reels ka screenshot apne bot ko bhejo",
                  "(jitne reels dikhein utna achha). Har hafte 1-2 screenshots kaafi hain."]
        return "\n".join(lines)
    top = new.get("top") or []
    if top:
        lines += ["", "🏆 Top reels:"]
        for i, s in enumerate(top, 1):
            r = reels.get(s, {})
            aw = _num(r.get("avg_watch_s"))
            lines.append(f"{i}. {specs[s]['title'][:48] if s in specs else s} — {_k(r.get('views'))} views"
                         + (f" · {aw:.0f}s avg watch" if aw is not None else "")
                         + (f" · {_k(r.get('shares'))} shares" if _num(r.get('shares')) is not None else "")
                         + f" ({_short(features(specs[s]['spec'])['series']) if s in specs else '-'})")
    if new.get("bottom"):
        s = new["bottom"][-1]
        lines += ["", f"😴 Sabse kam: {specs[s]['title'][:48] if s in specs else s} — {_k(reels.get(s, {}).get('views'))} views"]
    if not new.get("ready"):
        lines += ["", f"📈 Seekhne ke liye kam se kam {MIN_REELS} reels ke numbers chahiye (abhi {new.get('n_reels', 0)}).",
                  "Tab tak plan wahi rahega. Screenshots bhejte raho."]
    else:
        sw = new.get("series") or {}
        if sw:
            lines += ["", "📈 Series (1.00 = page ka average):",
                      " · ".join(f"{_short(s)} {w:.2f}x" for s, w in sorted(sw.items(), key=lambda x: -x[1]))]
        slot_w = new.get("slot") or {}
        if slot_w:
            best = max(slot_w, key=slot_w.get)
            pt = brain.post_time(today, int(best))
            ist = pt["ist"].replace(" (next day)", ", agle din")
            lines.append(f"🕒 Best time: {pt['et']} = {ist} — {slot_w[best]:.2f}x")
        hw = new.get("hook_style") or {}
        if hw:
            names = {"number": "number wale", "question": "sawaal wale", "you": "'You...' wale", "myth": "myth/galat-fehmi wale",
                     "statement": "seedhe statement"}
            lines.append("🎣 Hooks: " + ", ".join(f"{names.get(k, k)} {v:.2f}x" for k, v in sorted(hw.items(), key=lambda x: -x[1])))
        def count(week):
            c = {}
            for slots in (week or {}).values():
                for s in slots:
                    c[s] = c.get(s, 0) + 1
            return c
        before = count(old.get("week") if old.get("ready") else brain.calendar(use_learned=False)["week"])
        after = count(new.get("week"))
        moves = [f"{_short(s)} {after.get(s, 0)} slots (pehle {before.get(s, 0)})" for s in brain.SERIES
                 if after.get(s, 0) != before.get(s, 0)]
        lines += ["", "🔧 Agle hafte ka plan: " + ("; ".join(moves) if moves else "wahi rahega (sab barabar chal rahe hain)")]
    pages = [p for p in page_rows if _num(p.get("followers")) is not None]
    if pages:
        p = pages[-1]
        ch = _num(p.get("followers_change"))
        lines += ["", f"👥 Followers: {_k(p['followers'])}" + (f" ({'+' if ch >= 0 else ''}{int(ch)})" if ch is not None else "")]
    lines += ["", "Next: Insights > Reels ka screenshot bot ko bhejte raho (last 7 days). AI label hamesha ON."]
    text = "\n".join(lines)
    return text if len(text) <= notify.TEXT_MAX else text[:notify.TEXT_MAX - 1] + "…"


def report_due(today: dt.date | None = None, hour: int | None = None) -> bool:
    """Sundays from 8 AM India time (not in the night), once a week."""
    today = today or today_ist()
    hour = dt.datetime.now(brain._tz("Asia/Kolkata")).hour if hour is None else hour
    if today.weekday() != 6 or hour < 8:
        return False
    try:
        last = dt.date.fromisoformat(LAST_REPORT.read_text().split()[0])
    except (OSError, ValueError, IndexError):
        return True
    return (today - last).days >= 6


# --------------------------------------------------------------------------- the run
def run(telegram: bool = True, report_now: bool = False) -> int:
    """Read the inbox, store the numbers, update the weights, send the Sunday report."""
    if not notify.configured():
        log.error("learn: TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are not set; nothing to read")
        return 2
    box = inbox()
    rows, page_rows = load(STATS, FIELDS), load(PAGE, PAGE_FIELDS)
    index = spec_index()
    seen = today_ist().isoformat()
    read = matched = shots = failed = 0
    retry_from = None                        # a screenshot Gemini could not read now: read it again next run
    for msg_id, file_id, mime, uid, age_h in box["images"]:
        img = download(file_id)
        if not img:
            failed += 1
            continue
        try:
            shot = extract(img, mime)
        except Exception as e:  # noqa: BLE001 - one unreadable screenshot must not stop the rest
            log.warning(f"learn: screenshot {msg_id} not read ({type(e).__name__}: {str(e)[:160]})")
            failed += 1
            if age_h < 18 and retry_from is None:   # Telegram keeps it for 24 h: try again on a later run
                retry_from = uid
            continue
        shots += 1
        n, m = add(rows, page_rows, shot, index, seen, str(msg_id))
        read += n
        matched += m
        log.info(f"learn: screenshot {msg_id}: {shot['screen']}, {n} reel(s), {m} matched")
    old = load_weights()
    new = compute(rows, index)
    if box["images"]:
        save(rows, STATS, FIELDS)
        save(page_rows, PAGE, PAGE_FIELDS)
    write_json(WEIGHTS, new)
    if telegram and box["images"]:
        chat = _owner()
        note = (f"📊 {shots} screenshot(s) padh liye: {read} reels, {matched} hamari scripts se match hue."
                + ((" Kuch screenshot abhi padh nahi paya (Gemini busy); agle run mein dobara try karunga." if retry_from
                    else f" {failed} padh nahi paya (dobara bhejna).") if failed else "")
                + f"\nAb tak {new['n_reels']} reels ke numbers hain" + (" — system ab seekh raha hai." if new["ready"]
                                                                        else f"; {MIN_REELS} hone pe seekhna shuru hoga."))
        notify._ok(notify._call("sendMessage", {"chat_id": chat, "text": note}), "learn receipt")
    confirm(box["next_offset"] if retry_from is None else retry_from)
    if telegram and (report_now or "report" in box["commands"] or report_due()):
        text = report(rows, page_rows, index, new, old)
        notify._ok(notify._call("sendMessage", {"chat_id": _owner(), "text": text}), "weekly report")
        LAST_REPORT.parent.mkdir(parents=True, exist_ok=True)
        LAST_REPORT.write_text(f"{today_ist().isoformat()}\n")
        log.info("learn: weekly report sent")
    log.info(f"learn: {shots} screenshot(s), {read} reel(s) read, {matched} matched; weights from {new['n_reels']} reels "
             f"({'active' if new['ready'] else 'not yet'})")
    return 0
