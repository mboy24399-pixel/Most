"""Content brain: what to make each day, and how good each script must be before it is rendered.

Topics come from three places, all scored before they enter the queue:
  - the evergreen bank (content/evergreen.json): always there, even when everything online is down;
  - trending tech stories (Hacker News and Wikipedia's most-read list, both free public APIs), turned
    into "the idea behind the story" explainers for the AI News Explained series;
  - the writer's own suggestions.
A topic that repeats or closely overlaps an earlier one is dropped. A weekly calendar
(content/calendar.json) gives each of the day's slots a series; the best-scored waiting topic of that
series is made.

Scripts get a retention pass: a hook of at most 11 words, beats of at most 15 words, an open loop in the
hook that a later beat pays off, pattern-interrupt scenes, a last line that calls back to the hook, plain
words, one concrete example, and a fact note for every number on screen.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import urllib.request
from pathlib import Path

from .util import ROOT, log

CONTENT = ROOT / "content"
STATE = ROOT / "state" / "last_batch.txt"
SERIES = ["AI Myth vs Fact", "How It Works in 30s", "Scam Alert", "Tech You Use Daily", "AI News Explained"]
NEWS = "AI News Explained"
# scenes that break the rhythm: a 3D object, physics, a hand-drawn or map scene, a question, a big type moment
INTERRUPT_CARDS = {"quiz", "collapse", "dominoes", "pile", "warp", "swarm", "text3d", "device3d", "globe3d", "bars3d",
                   "map", "route", "whiteboard", "scribble", "reveal", "alert"}
_STOP = set("""a an the and or but if of to in on at by for with from as is are was were be been being it its this
that these those you your yours we our they their he she his her i me my not no so than then there here what
which who whom how why when where can could will would should may might must do does did done just only very
more most less few one two three about into over under after before again also too any all each every some
such own same other out up down off once both while because until""".split())


# --------------------------------------------------------------------------- calendar and posting times
_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
_WARNED: set[str] = set()
_DEFAULT_WEEK = {d: [SERIES[(i + k) % len(SERIES)] for k in range(3)] for i, d in enumerate(_DAYS)}


def learned() -> dict:
    """The learning loop's weights (content/weights.json) once it has enough data; {} otherwise or with
    LEARN=off."""
    if os.environ.get("LEARN", "on").strip().lower() in ("0", "off", "no", "false"):
        return {}
    try:
        w = json.loads((CONTENT / "weights.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return w if isinstance(w, dict) and w.get("ready") else {}


def calendar(use_learned: bool = True) -> dict:
    """content/calendar.json, checked: a missing, broken or half-edited file never stops the daily run
    (bad parts fall back to a built-in rotation of the five series and the default posting times).
    Once the learning loop is ready, its weekly plan replaces the file's week (use_learned=False: the file's)."""
    try:
        cal = json.loads((CONTENT / "calendar.json").read_text(encoding="utf-8"))
        if not isinstance(cal, dict):
            raise ValueError("not a JSON object")
    except (OSError, ValueError) as e:
        if not _WARNED:                                   # once per run, not on every lookup
            _WARNED.add("calendar")
            log.warning(f"brain: content/calendar.json unusable ({e}); using the built-in calendar")
        cal = {}
    week = cal.get("week") if isinstance(cal.get("week"), dict) else {}
    good = {d: [x for x in week.get(d, []) if x in SERIES] if isinstance(week.get(d), list) else [] for d in _DAYS}
    cal["week"] = {d: good[d] or _DEFAULT_WEEK[d] for d in _DAYS}
    plan = learned().get("week") if use_learned else None
    if isinstance(plan, dict):
        days = {d: [x for x in plan.get(d, []) if x in SERIES] if isinstance(plan.get(d), list) else [] for d in _DAYS}
        if all(len(days[d]) == 3 for d in _DAYS):
            cal["week"], cal["learned"] = days, True
    series = cal.get("series") if isinstance(cal.get("series"), dict) else {}
    cal["series"] = {k: str(series.get(k) or "") for k in SERIES}
    times = [t for t in cal.get("post_times_et") or [] if isinstance(t, str) and re.fullmatch(r"\d{1,2}:\d{2}", t.strip())]
    cal["post_times_et"] = [t.strip() for t in times] or ["08:00", "12:00", "20:00"]
    return cal


def series_brief(series: str) -> str:
    return calendar()["series"].get(series, "")


def _date(date: str | dt.date | None) -> dt.date:
    if isinstance(date, dt.date):
        return date
    if date:
        s = str(date).replace("-", "")
        return dt.date(int(s[:4]), int(s[4:6]), int(s[6:8]))
    return dt.datetime.now(_tz("Asia/Kolkata")).date()


def _tz(name: str):
    from zoneinfo import ZoneInfo
    return ZoneInfo(name)


def series_for(date: str | dt.date | None, slot: int) -> str:
    """The calendar's series for slot 1, 2, 3... of a day (India date)."""
    week = calendar()["week"]
    day = week[_date(date).strftime("%a")]
    return day[(max(1, slot) - 1) % len(day)]


def post_time(date: str | dt.date | None, slot: int) -> dict:
    """Suggested posting time for a slot: US Eastern time on the video's date, shown in India time."""
    times = calendar().get("post_times_et") or ["08:00", "12:00", "20:00"]
    hh, mm = map(int, times[(max(1, slot) - 1) % len(times)].split(":"))
    d = _date(date)
    et = dt.datetime(d.year, d.month, d.day, hh, mm, tzinfo=_tz("America/New_York"))
    ist = et.astimezone(_tz("Asia/Kolkata"))
    fmt = lambda x: x.strftime("%I:%M %p").lstrip("0")  # noqa: E731
    return {"et": f"{fmt(et)} ET", "ist": f"{fmt(ist)} IST" + (" (next day)" if ist.date() > d else ""),
            "iso": ist.isoformat(timespec="minutes")}


def delivered_today(date: str | dt.date | None = None) -> int:
    """Videos already delivered today (state/last_batch.txt: 'YYYY-MM-DD N', India date)."""
    try:
        day, n = STATE.read_text().split()[:2]
        return int(n) if day == _date(date).isoformat() else 0
    except (OSError, ValueError):
        return 0


# --------------------------------------------------------------------------- repeats
def _words(text: str) -> set[str]:
    return {w[:5] for w in re.findall(r"[a-z0-9]+", str(text).lower()) if w not in _STOP and len(w) > 2}


def similarity(a: str, b: str) -> float:
    wa, wb = _words(a), _words(b)
    return len(wa & wb) / max(1, min(len(wa), len(wb))) if wa and wb else 0.0


def is_repeat(topic: str, history: list[str], limit: float = 0.6) -> str | None:
    """The earlier topic this one repeats (most of its key words), else None."""
    best = max(history, key=lambda h: similarity(topic, h), default=None)
    return best if best is not None and similarity(topic, best) >= limit else None


# --------------------------------------------------------------------------- sources
def evergreen() -> list[dict]:
    try:
        return json.loads((CONTENT / "evergreen.json").read_text(encoding="utf-8"))["topics"]
    except (OSError, ValueError, KeyError):
        return []


_TECH = re.compile(r"\b(ai|a\.i\.|artificial intelligence|chatbot|gpt|llm|model|neural|robot|algorithm|app|apps|phone|"
                   r"iphone|android|chip|chips|gpu|nvidia|semiconductor|software|hardware|computer|internet|online|"
                   r"cyber|hack|hacker|hacked|malware|ransomware|password|privacy|data|encryption|browser|google|"
                   r"apple|microsoft|meta|openai|anthropic|deepfake|quantum|satellite|starlink|5g|wi-?fi|bluetooth|"
                   r"battery|electric|camera|drone|video game|console|crypto|bitcoin|blockchain|cloud|server|"
                   r"tech|technology|digital|social media|tiktok|youtube|facebook|instagram|whatsapp)\b", re.I)


def _get_json(url: str, timeout: float = 10) -> object:
    req = urllib.request.Request(url, headers={"User-Agent": "most-shorts/1.0 (educational reels; github.com/mboy24399-pixel/Most)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch_trending(limit: int = 25, timeout: float = 10) -> list[dict]:
    """Tech headlines people are reading now: Hacker News front page and Wikipedia's most-read
    articles (yesterday), filtered to tech. Never raises: [] when offline."""
    out: list[dict] = []
    try:
        ids = _get_json("https://hacker-news.firebaseio.com/v0/topstories.json", timeout)[:30]
        for i in ids:
            it = _get_json(f"https://hacker-news.firebaseio.com/v0/item/{int(i)}.json", timeout) or {}
            if it.get("title"):
                out.append({"title": it["title"], "url": it.get("url") or f"https://news.ycombinator.com/item?id={i}",
                            "source": "Hacker News"})
    except Exception as e:  # noqa: BLE001 - trending is a bonus, never a requirement
        log.info(f"brain: Hacker News unavailable ({type(e).__name__})")
    try:
        y = dt.datetime.now(dt.timezone.utc).date() - dt.timedelta(days=1)
        feed = _get_json(f"https://api.wikimedia.org/feed/v1/wikipedia/en/featured/{y:%Y/%m/%d}", timeout) or {}
        for a in (feed.get("mostread") or {}).get("articles", [])[:60]:
            text = f"{a.get('normalizedtitle', '')} {a.get('description', '')} {a.get('extract', '')[:200]}"
            if _TECH.search(text):
                out.append({"title": f"{a.get('normalizedtitle', '')}: {a.get('description', '')}".strip(": "),
                            "url": (a.get("content_urls") or {}).get("desktop", {}).get("page", ""), "source": "Wikipedia most read"})
    except Exception as e:  # noqa: BLE001
        log.info(f"brain: Wikipedia most-read unavailable ({type(e).__name__})")
    seen, uniq = set(), []
    for h in out:
        k = h["title"].lower()
        if k not in seen:
            seen.add(k)
            uniq.append(h)
    return uniq[:limit]


TREND_SYSTEM = """You turn trending tech stories into topics for original 40-45 second faceless explainer \
reels for a general English-speaking audience (US, UK, Canada, Australia), series "AI News Explained".
Return one JSON object: {"topics": [{"topic": "...", "angle": "...", "from": "the headline it came from"}]}.

For each useful headline, find the general idea a viewer needs to understand it (what an AI agent is, why
chips are scarce, how a data breach happens) and make that the topic. The video explains the idea, which
stays true; it does not report the news itself, because news facts can change and cannot be checked yet.
- topic: a plain title, at most 70 characters ("What an AI agent actually is").
- angle: one sentence for the scriptwriter: the hook that links to the story, and the takeaway.
Skip headlines about politics, elections, wars, crime victims, lawsuits, stock prices, company finances,
celebrities or private people, health or medicine, and anything that is not about technology."""

SCORE_SYSTEM = """You score topic ideas for original 40-45 second faceless explainer reels about AI and \
everyday tech, for a general English-speaking audience scrolling Facebook Reels.
For each numbered topic return integers 0-10:
- curiosity: would a typical viewer stop scrolling to find out?
- share: would they send it to a friend or family member (useful, surprising, protective)?
- visual: can it be shown with animated diagrams, devices, maps or charts?
- clarity: can it be explained truthfully in about 80 spoken words?
- fit: does it fit the series it is assigned to?
- risk: 0 = safe; higher for medical, legal or money advice, politics, real private people, claims that
  cannot be checked, fast-changing facts, or fear-mongering.
Also give "repeat": the earlier topic it closely repeats (from the list given), or "".
Return one JSON object: {"scores": [{"i": 1, "curiosity": 0, "share": 0, "visual": 0, "clarity": 0,
"fit": 0, "risk": 0, "repeat": ""}]}"""


def _score_value(s: dict) -> float:
    g = lambda k: max(0.0, min(10.0, float(s.get(k, 0) or 0)))  # noqa: E731
    base = (2 * g("curiosity") + 2 * g("share") + g("visual") + g("clarity") + g("fit")) / 7 * 10
    return round(base - 4 * g("risk"), 1)


def score(cands: list[dict], history: list[str]) -> list[dict]:
    """Scores (0-100) from the writer model; risky or repeated topics are dropped. Without a model the
    candidates keep a neutral 50 so the queue still fills."""
    from . import writer
    if not cands:
        return []
    if not writer.available()[0]:
        return [learn_adjust({**c, "score": 50.0}) for c in cands]
    lines = [f"{i + 1}. [{c['series']}] {c['topic']} - {c.get('angle', '')}" for i, c in enumerate(cands)]
    prompt = ("Earlier topics (do not repeat):\n- " + "\n- ".join(history[-150:] or ["(none)"]) +
              "\n\nTopics to score:\n" + "\n".join(lines))
    try:
        data = writer._ask_json(SCORE_SYSTEM, prompt, temperature=0.2)
    except Exception as e:  # noqa: BLE001 - unscored topics are still usable
        log.warning(f"brain: topic scoring failed ({e}); using neutral scores")
        return [learn_adjust({**c, "score": 50.0}) for c in cands]
    by_i = {int(s.get("i", 0)): s for s in data.get("scores", []) or [] if isinstance(s, dict) and str(s.get("i", "")).isdigit()}
    out = []
    for i, c in enumerate(cands):
        s = by_i.get(i + 1)
        if s is None:
            out.append({**c, "score": 50.0})
            continue
        if float(s.get("risk", 0) or 0) >= 6:
            log.info(f"brain: dropped risky topic: {c['topic']}")
            continue
        if str(s.get("repeat", "")).strip():
            log.info(f"brain: dropped repeat: {c['topic']} (~ {s['repeat']})")
            continue
        out.append({**c, "score": _score_value(s), "scores": {k: s.get(k) for k in ("curiosity", "share", "visual", "clarity", "fit", "risk")}})
    return [learn_adjust(c) for c in out]


def learn_adjust(c: dict) -> dict:
    """A topic's score times what its series and its source have earned on the page (learning loop)."""
    w = learned()
    if not w:
        return c
    src = str(c.get("source") or "")
    src = "trending" if src.startswith("trending") else src
    k = float((w.get("series") or {}).get(c.get("series"), 1.0)) * float((w.get("source") or {}).get(src, 1.0))
    if abs(k - 1) < 1e-6:
        return c
    return {**c, "score": round(max(0.0, min(100.0, float(c.get("score", 50)) * k)), 1), "learned_x": round(k, 3)}


def hook_bonus(text: str) -> int:
    """Extra points (of 31) for a hook in a style that has done well on the page (a 1.2x style: +2; a
    0.8x style: -2); 0 until the learning loop is ready."""
    w = learned().get("hook_style") or {}
    if not w:
        return 0
    from .learn import hook_style
    return int(round(10 * (float(w.get(hook_style(text), 1.0)) - 1)))


def _history(rows: list[dict]) -> list[str]:
    hist = [r["topic"] for r in rows if r.get("topic")]
    for p in (ROOT / "specs").glob("*.json"):
        try:
            hist.append(json.loads(p.read_text(encoding="utf-8")).get("title", ""))
        except (OSError, ValueError):
            pass
    return [h for h in hist if h]


def waiting_by_series(rows: list[dict]) -> dict[str, int]:
    from . import queue
    out = {s: 0 for s in SERIES}
    for r in queue.pending(rows, len(rows)):
        s = r.get("series") or ""
        if s in out:
            out[s] += 1
    return out


def guess_series(topic: str, notes: str = "") -> str:
    """A series for a topic that came without one (older queue rows, the topics sheet)."""
    t = f"{topic} {notes}".lower()
    if re.search(r"\bmyth\b|not invented|real reason|isn't|is not|actually true|really", t):
        return "AI Myth vs Fact"
    if re.search(r"scam|phishing|fraud|fake |hacker|steal", t):
        return "Scam Alert"
    if re.search(r"\b(ai|chatbot|model|agent|deepfake)\b", t) and re.search(r"\bwhat\b|news|means", t):
        return NEWS
    if re.search(r"^why (your|does your|do your)|your phone|your laptop|wi-?fi|battery", t):
        return "Tech You Use Daily"
    return "How It Works in 30s"


def tag_untagged(rows: list[dict]) -> int:
    """Give waiting rows without a series one (and a modest score), so the calendar can pick them."""
    from . import queue
    n = 0
    for r in queue.pending(rows, len(rows)):
        if not r.get("series"):
            r["series"] = guess_series(r.get("topic", ""), r.get("notes", ""))
            r["score"] = r.get("score") or "55"
            r["source"] = r.get("source") or "queue"
            n += 1
    return n


def refill(rows: list[dict], per_series: int | None = None) -> int:
    """Keep at least `per_series` scored topics waiting for every series. Returns topics added."""
    from . import queue, writer
    tag_untagged(rows)
    per = per_series if per_series is not None else int(os.environ.get("TOPICS_PER_SERIES", "2") or 2)
    need = {s: max(0, per - n) for s, n in waiting_by_series(rows).items()}
    if not any(need.values()):
        return 0
    history = _history(rows)
    cands: list[dict] = []

    def take(c: dict) -> bool:
        if need.get(c["series"], 0) <= 0 or is_repeat(c["topic"], history + [x["topic"] for x in cands]):
            return False
        cands.append(c)
        return True
    # 1. evergreen bank, in order
    for t in evergreen():
        if need.get(t["series"], 0) > sum(1 for c in cands if c["series"] == t["series"]):
            take({"series": t["series"], "topic": t["topic"], "angle": t.get("angle", ""), "source": "evergreen"})
    have = lambda s: sum(1 for c in cands if c["series"] == s)  # noqa: E731
    # 2. trending stories for the news series
    if need.get(NEWS, 0) > have(NEWS) and writer.available()[0]:
        heads = fetch_trending()
        if heads:
            try:
                data = writer._ask_json(TREND_SYSTEM, "Trending headlines:\n" + "\n".join(f"- {h['title']}" for h in heads),
                                        temperature=0.7)
                for it in data.get("topics", []) or []:
                    src = next((h for h in heads if h["title"][:40].lower() in str(it.get("from", "")).lower()), None)
                    take({"series": NEWS, "topic": " ".join(str(it.get("topic", "")).split())[:90],
                          "angle": " ".join(str(it.get("angle", "")).split())[:300],
                          "source": f"trending: {src['url']}" if src and src.get("url") else "trending"})
            except Exception as e:  # noqa: BLE001
                log.warning(f"brain: could not turn trending stories into topics ({e})")
    # 3. the writer's own suggestions for any series still short
    short = [s for s in SERIES if need.get(s, 0) > have(s)]
    if short and writer.available()[0]:
        try:
            items = writer.suggest_topics(history + [c["topic"] for c in cands], 3 * len(short), series=short)
            for it in items:
                take({"series": it.get("series") if it.get("series") in short else short[0], "topic": it["topic"],
                      "angle": it.get("angle", ""), "source": "suggested"})
        except Exception as e:  # noqa: BLE001
            log.warning(f"brain: topic suggestions failed ({e})")
    scored = score(cands, history)
    keep: list[dict] = []
    for s in SERIES:                        # the best-scored ones fill each series' gap
        keep += sorted([c for c in scored if c["series"] == s], key=lambda c: -c["score"])[:need.get(s, 0)]
    added = queue.add_topics(rows, [{"topic": c["topic"], "angle": c.get("angle", ""), "series": c["series"],
                                     "score": f"{c['score']:.0f}", "source": c.get("source", "")} for c in keep],
                             {p.stem for p in (ROOT / "specs").glob("*.json")})
    log.info(f"brain: {added} topic(s) added ({', '.join(f'{s}: {need[s]} needed' for s in SERIES if need[s])})")
    return added


def enabled() -> bool:
    """BRAIN=off (repository variable) goes back to the plain queue and the old script writer."""
    return os.environ.get("BRAIN", "on").strip().lower() not in ("0", "off", "no", "false")


def pick(rows: list[dict], date: str | dt.date | None, slot: int, retry_failed: bool = False, exclude=()) -> dict | None:
    """The waiting topic for this slot: the calendar's series, best score first; any series if that one
    has nothing waiting; older rows (no series) last-resort in queue order. With the brain off: queue order."""
    from . import queue
    waiting = [r for r in queue.pending(rows, len(rows), retry_failed) if r not in exclude]
    if not waiting:
        return None
    if not enabled():
        return waiting[0]
    want = series_for(date, slot)
    sc = lambda r: float(r.get("score") or 0)  # noqa: E731
    same = sorted([r for r in waiting if r.get("series") == want], key=lambda r: -sc(r))
    if same:
        return same[0]
    tagged = sorted([r for r in waiting if r.get("series") in SERIES], key=lambda r: -sc(r))
    return tagged[0] if tagged else waiting[0]


# --------------------------------------------------------------------------- retention pass
def syllables(word: str) -> int:
    w = re.sub(r"[^a-z]", "", word.lower())
    if not w:
        return 0
    groups = re.findall(r"[aeiouy]+", w)
    n = len(groups)
    if w.endswith("e") and not w.endswith(("le", "ee", "ie", "ye")) and n > 1:
        n -= 1
    return max(1, n)


# long words a general audience knows from tech news; they do not count against plain language
KNOWN_LONG = set("""technology encryption encrypted algorithm algorithms artificial intelligence information electricity
satellite satellites battery batteries bluetooth computer computers internet notification notifications
application applications automatically automatic generation generator generators password passwords
authentication authenticator photography video videos camera cameras temperature everybody everything
anybody anything security privacy microphone microphones communication electronic electronics material
calculator calculators digital original memory memories processor processors category delivery deliveries everyone
experience available especially definitely television immediately emergency activity ability reality identity
community university opportunity variety society majority independent entertainment literally actually usually
apparently particular registration verification location locations conversation conversations energy""".split())


def fk_grade(text: str) -> float:
    words = re.findall(r"[A-Za-z']+", text)
    sents = max(1, len(re.findall(r"[.!?]+", text)) or 1)
    if not words:
        return 0.0
    syl = sum(syllables(w) for w in words)
    return 0.39 * len(words) / sents + 11.8 * syl / len(words) - 15.59


def _spoken(beat: dict) -> str:
    """The voiceover as spoken: [display|spoken] becomes the spoken part, *emphasis* marks dropped."""
    return re.sub(r"\[([^\]|]*)\|([^\]]*)\]", r"\2", str(beat.get("say", ""))).replace("*", "")


def retention_problems(beats: list[dict], data: dict, hook: str | None = None) -> list[str]:
    """Pacing and structure rules for a script; each problem is sent back to the writer to fix."""
    bad: list[str] = []
    if not beats:
        return ["no beats"]
    spoken = [_spoken(b) for b in beats]
    counts = [len(s.split()) for s in spoken]
    if counts[0] > 11:
        bad.append(f"the hook (beat 1) has {counts[0]} words; keep it to 11 or fewer so it lands in the first 3 seconds")
    for i, n in enumerate(counts):
        if n > 15:
            bad.append(f"beat {i + 1} has {n} spoken words; split it or cut it to 15 or fewer")
    if hook:
        if similarity(spoken[0], hook) < 0.5:
            bad.append(f"beat 1 must be the chosen hook (lightly edited at most): \"{hook}\"")
    loop = data.get("loop") or {}
    q, k = str(loop.get("question", "")).strip(), loop.get("payoff_beat")
    if not q:
        bad.append("loop.question is empty: the hook must open a question the viewer wants answered")
    if not isinstance(k, int) or not (2 <= k <= len(beats) - 1):
        bad.append(f"loop.payoff_beat must be the number of the beat (2 to {len(beats) - 1}) that answers the hook's question, before the last beat")
    hook_words = _words(spoken[0]) - {"never", "every", "thing", "thin"}
    if hook_words and not (hook_words & _words(spoken[-1])):
        key = sorted(hook_words, key=len, reverse=True)[0]
        bad.append(f"the last line should call back to the hook: bring back one of its key words (e.g. '{key}...') so the video loops")
    kinds = [str((b.get("card") or {}).get("type", "")) for b in beats]
    hits = [i for i, t in enumerate(kinds) if t in INTERRUPT_CARDS and i > 0]
    if len(hits) < (3 if len(beats) >= 9 else 2):
        bad.append(f"use at least {3 if len(beats) >= 9 else 2} pattern-interrupt scenes after the hook (quiz, device3d, globe3d, map, route, "
                   "whiteboard, scribble, collapse, dominoes, pile, warp, swarm, text3d, bars3d, reveal or alert)")
    ex = str(data.get("example", "")).strip()
    if not ex:
        bad.append("example is empty: name the one concrete example the video is built around")
    elif not (_words(ex) & _words(" ".join(spoken))):
        bad.append(f"the concrete example ('{ex[:60]}') never appears in the voiceover")
    grade = fk_grade(" ".join(spoken))
    if grade > 9.0:
        bad.append(f"the wording reads at school grade {grade:.0f}; use shorter, plainer words (aim for grade 8 or lower)")
    hard = sorted({w.lower() for s in spoken for w in re.findall(r"[A-Za-z]+", s)
                   if syllables(w) >= 4 and w.lower() not in KNOWN_LONG})
    if len(hard) > 3:
        bad.append(f"too many long words for a general audience: {', '.join(hard[:6])}; say them plainly")
    return bad


_NUM = re.compile(r"\d[\d,.]*")


def number_problems(beats: list[dict], notes: list[str]) -> list[str]:
    """Every number shown or spoken needs a fact note with the same number (the reviewer checks it)."""
    joined = " ".join(notes).replace(",", "")
    bad = []
    for i, b in enumerate(beats):
        shown = re.findall(r"\[([^\]|]*)\|", str(b.get("say", ""))) + [str(b.get("say", ""))]
        card = json.dumps({k: v for k, v in (b.get("card") or {}).items() if not k.endswith("cue") and k != "type"})
        for text in shown + [card]:
            for m in _NUM.findall(text):
                n = m.rstrip(".,").replace(",", "")
                if len(n) >= 4 and set(n) <= {"0", "1"}:      # a binary code shown as an example, not a claim
                    continue
                if n and n not in joined and n not in ("0", "1", "2", "3"):
                    bad.append(f"beat {i + 1} shows the number {m.rstrip('.,')} but no fact note gives it; add a note with its source")
    return sorted(set(bad))[:6]
