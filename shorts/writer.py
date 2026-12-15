"""Optional script writer: turns a topics.csv row with no spec into specs/<slug>.json.

It is OFF unless Anthropic credentials are present (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an
`ant auth login` profile) and SCRIPT_WRITER is not "none". It is a paid API, so it never runs by
surprise: without it, rows lacking a spec are marked needs_script and skipped.

Claude writes only the content (beats, card text, post copy, fact notes) through a strict JSON
schema; the look (fonts, colours, music, caption style) comes from a rotating preset so videos
differ from each other. Every spec is validated before use and tagged "review": "required".
"""
from __future__ import annotations

import copy
import importlib.util
import json
import os
import re
import time
from pathlib import Path

from .spec import norm, parse_say, validate
from .util import SPECS, log, write_json

MODEL = os.environ.get("SCRIPT_MODEL", "claude-opus-5-5")
VOICES = ["af_heart", "af_bella", "am_michael", "am_fenrir", "am_puck", "bf_emma", "bm_george"]

# --------------------------------------------------------------------------- look presets
_MUSIC = {
    "calm": {"key": "E", "bpm": 72, "progression": [[0, "add9"], [5, "maj7"], [9, "min7"], [7, "sus2"]],
             "plucks": False, "brightness": 0.65, "cutoff": 3200, "reverb": 3.6, "wet": 0.45},
    "bright": {"key": "D", "bpm": 88, "progression": [[0, "maj7"], [9, "min7"], [5, "maj9"], [7, "sus4"]],
               "plucks": True, "pluck_density": 0.7, "pattern": [0, 2, 1, 3, 2, 1, 0, 2],
               "brightness": 0.5, "cutoff": 2400, "reverb": 2.6, "wet": 0.33},
    "drive": {"key": "A", "bpm": 100, "progression": [[0, "min7"], [8, "maj7"], [3, "maj"], [10, "sus2"]],
              "plucks": True, "pluck_density": 0.85, "pattern": [0, 1, 2, 1, 3, 2, 1, 2],
              "brightness": 0.45, "cutoff": 2200, "reverb": 2.2, "wet": 0.3},
    "warm": {"key": "F", "bpm": 80, "progression": [[0, "maj9"], [9, "min9"], [5, "6"], [7, "sus4"]],
             "plucks": True, "pluck_density": 0.55, "pattern": [0, 2, 3, 1, 2, 0, 1, 3],
             "brightness": 0.55, "cutoff": 2800, "reverb": 3.0, "wet": 0.38},
}
PRESETS: dict[str, dict] = {
    "navy-mint": {
        "theme": {"bg_top": "#0A1020", "bg_bottom": "#0F1D36", "accent": "#34E39A", "text": "#F3F6FA",
                  "muted": "#8D9BB4", "font_head": "Montserrat-Black.ttf", "font_body": "Montserrat-Bold.ttf",
                  "pattern": "dots", "panel": "glass", "header": "pill", "radius": 36, "glows": 3},
        "captions": {"font": "Montserrat-ExtraBold.ttf", "size": 78, "mode": "box", "max_words": 3, "y": 1395,
                     "upper": True, "progress": {"y": 0, "h": 9}},
        "music": "bright", "motion": "push"},
    "midnight-sky": {
        "theme": {"bg_top": "#070A1A", "bg_bottom": "#141D45", "accent": "#5CC8FF", "text": "#FFFFFF",
                  "muted": "#97A3C7", "font_head": "Anton-Regular.ttf", "font_body": "Poppins-SemiBold.ttf",
                  "pattern": "stars", "panel": "glass", "panel_alpha": 0.05, "header": "plain", "radius": 28,
                  "glows": 2},
        "captions": {"font": "Poppins-ExtraBold.ttf", "size": 82, "mode": "pop", "max_words": 2, "y": 1365,
                     "upper": True},
        "music": "calm", "motion": "breathe"},
    "charcoal-amber": {
        "theme": {"bg_top": "#121212", "bg_bottom": "#211C15", "accent": "#FFB23F", "text": "#FAF7F2",
                  "muted": "#A8A194", "font_head": "ArchivoBlack-Regular.ttf", "font_body": "Poppins-SemiBold.ttf",
                  "pattern": "lines", "panel": "stripe", "panel_alpha": 0.07, "header": "solid", "radius": 18,
                  "glows": 2, "glow": False},
        "captions": {"font": "Poppins-Black.ttf", "size": 76, "mode": "color", "max_words": 3, "y": 1400,
                     "upper": True, "progress": {"y": 0, "h": 10}},
        "music": "drive", "motion": "pull"},
    "plum-coral": {
        "theme": {"bg_top": "#160B1E", "bg_bottom": "#2A1433", "accent": "#FF7A6B", "text": "#FFF5F2",
                  "muted": "#B79DB5", "font_head": "Montserrat-Black.ttf", "font_body": "Poppins-SemiBold.ttf",
                  "pattern": "arcs", "panel": "glass", "header": "pill", "radius": 30, "glows": 3},
        "captions": {"font": "Poppins-Black.ttf", "size": 78, "mode": "box", "max_words": 2, "y": 1380,
                     "upper": True},
        "music": "warm", "motion": "breathe"},
    "forest-lime": {
        "theme": {"bg_top": "#0B1712", "bg_bottom": "#12291F", "accent": "#B6F24A", "text": "#F2F7EE",
                  "muted": "#94A89A", "font_head": "ArchivoBlack-Regular.ttf", "font_body": "Montserrat-Bold.ttf",
                  "pattern": "dots", "panel": "stripe", "header": "solid", "radius": 20, "glows": 2, "glow": False},
        "captions": {"font": "Montserrat-ExtraBold.ttf", "size": 76, "mode": "color", "max_words": 3, "y": 1400,
                     "upper": True, "progress": {"y": 0, "h": 9}},
        "music": "drive", "motion": "push"},
    "slate-sky": {
        "theme": {"bg_top": "#0E1319", "bg_bottom": "#1B2430", "accent": "#7CC4FF", "text": "#F4F7FB",
                  "muted": "#94A2B4", "font_head": "Anton-Regular.ttf", "font_body": "Montserrat-SemiBold.ttf",
                  "pattern": "lines", "panel": "glass", "header": "plain", "radius": 26, "glows": 2},
        "captions": {"font": "Poppins-ExtraBold.ttf", "size": 80, "mode": "pop", "max_words": 2, "y": 1370,
                     "upper": True, "progress": {"y": 0, "h": 8}},
        "music": "calm", "motion": "pull"},
}


def pick_preset(row_id: str) -> str:
    """Rotate presets so consecutive videos never share a look."""
    names = sorted(PRESETS)
    try:
        return names[int(row_id) % len(names)]
    except ValueError:
        return names[sum(map(ord, row_id)) % len(names)]


def style_for(preset: str) -> dict:
    p = copy.deepcopy(PRESETS[preset])
    return {"theme": p["theme"], "captions": p["captions"], "music": copy.deepcopy(_MUSIC[p["music"]]),
            "sfx": {"enabled": True, "band": [400, 3800]}, "mix": {"music_db": -20, "sfx_db": -27},
            "motion": p["motion"], "beat_gap": 0.3}


# --------------------------------------------------------------------------- output schema
def _obj(props: dict) -> dict:
    """Strict object: every field required (empty string / list means "not used")."""
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


S, B, N = {"type": "string"}, {"type": "boolean"}, {"type": "number"}
I = {"type": "integer"}


def _arr(item: dict) -> dict:
    return {"type": "array", "items": item}


CARD_SCHEMAS = [
    _obj({"type": {"const": "title"}, "kicker": S, "headline": S, "sub": S, "strike": S}),
    _obj({"type": {"const": "stat"}, "kicker": S, "value": S, "label": S, "sub": S, "cue": S}),
    _obj({"type": {"const": "alert"}, "kicker": S, "value": S, "label": S, "sub": S, "cue": S}),
    _obj({"type": {"const": "list"}, "title": S, "items": _arr(_obj({"text": S, "strike": B, "cue": S})), "footer": S}),
    _obj({"type": {"const": "pairs"}, "title": S, "items": _arr(_obj({"from": S, "to": S, "cue": S, "to_cue": S}))}),
    _obj({"type": {"const": "compare"},
          "left": _obj({"title": S, "rows": _arr(_obj({"text": S, "good": B}))}),
          "right": _obj({"title": S, "rows": _arr(_obj({"text": S, "good": B}))}),
          "winner": {"type": "string", "enum": ["left", "right", ""]}, "verdict": S}),
    _obj({"type": {"const": "bars"}, "title": S,
          "items": _arr(_obj({"label": S, "value": N, "display": S, "cue": S})), "note": S}),
    _obj({"type": {"const": "equation"}, "kicker": S,
          "parts": _arr(_obj({"text": S, "label": S, "accent": B, "cue": S})), "note": S}),
    _obj({"type": {"const": "ring"}, "kicker": S, "value": S, "label": S, "sub": S, "sweep": N}),
    _obj({"type": {"const": "grid"}, "title": S, "cols": I, "rows": I, "fill": I, "label": S}),
    _obj({"type": {"const": "timeline"}, "parts": _arr(_obj({"text": S, "accent": B, "cue": S})),
          "left": _obj({"label": S, "value": S}), "right": _obj({"label": S, "value": S}), "note": S}),
]
SCHEMA = _obj({
    "title": S,
    "series": S,
    "voice": {"type": "string", "enum": VOICES},
    "beats": _arr(_obj({"say": S, "card": {"anyOf": CARD_SCHEMAS}})),
    "post": _obj({"title": S, "description": S, "hashtags": _arr(S), "fact_notes": _arr(S)}),
})

SYSTEM = """You write scripts for original 30-40 second vertical explainer videos (faceless: animated \
text cards, AI voiceover, word-by-word captions). You return one JSON object that matches the schema.

Script rules
- 5 to 7 beats. 85 to 105 spoken words in total (about 35 seconds). Short sentences, spoken style.
- Beat 1 is the hook and must land in the first two seconds: a question or a surprising claim, 12 words max.
- The last beat is the takeaway: one concrete thing the viewer can do or remember.
- Every claim must be well established and checkable. No medical, legal or financial advice; no
  invented statistics. If you are not sure of a number, leave it out. In post.fact_notes give one line
  per number or claim used, with the arithmetic or the reference it comes from, for a human checker.
- Write in your own words. Do not quote or closely paraphrase any article, book or video. A named
  person's published idea may be mentioned with attribution (e.g. "David Allen's two-minute rule").
- Markup inside "say": write [display|spoken] when a number or symbol should be shown one way and read
  another, e.g. [72|seventy two], [24%|twenty four percent], [$10K|ten thousand dollars]. Otherwise write
  numbers as words. Mark at most one word per beat as *emphasis*. No other markup, no emoji.

Card rules (one card per beat; it shows that beat's idea)
- Use at least four different card types and no type more than twice. Beat 1 is a title, stat or ring card.
- On-screen text is short: headline lines of 1-3 words (use \\n between lines, max 3 lines), values of
  8 characters max ("72%", "~3 YRS"), list items and compare rows of 2-5 words, 2-4 items per list,
  2-3 pairs, 2-4 bars, 3-7 equation parts.
- Empty string / empty list / false mean "not used". "cue" fields hold ONE word from that beat's spoken
  text; the element appears when that word is spoken. Leave cues empty when unsure.
- title: kicker (small label), headline, sub (one short line), strike (a myth to cross out).
- stat / alert: big value with label and sub; alert is for warnings.
- list: numbered items, strike=true crosses an item out; footer is a short punchline.
- pairs: "from" (crossed out) becomes "to".
- compare: two columns with rows marked good/bad; winner is "left", "right" or "".
- bars: numeric values on one scale; "display" is the text shown on the bar ("9 yrs").
- equation: parts such as "72", "÷", "RATE", "=", "YEARS"; label is a small caption under a part.
- ring: a progress ring with a value inside; sweep is 0-1.
- grid: cols x rows squares (max 40) with "fill" of them highlighted; label under it.
- timeline: equation parts on top, then a line from left {label, value} to right {label, value}.

Post: title under 70 characters; description of 2-3 sentences that adds value (no clickbait);
4-6 lowercase hashtags including #shorts. The series is a 1-3 word channel segment name."""


# --------------------------------------------------------------------------- validation
def _clean(card: dict) -> dict:
    """Drop the schema's "unused" placeholders so cards get their defaults."""
    out: dict = {}
    for k, v in card.items():
        if v in ("", [], None) or (k == "winner" and not v):
            continue
        if isinstance(v, dict):
            v = _clean(v)
        elif isinstance(v, list):
            v = [_clean(x) if isinstance(x, dict) else x for x in v]
        out[k] = v
    return out


def card_problems(i: int, card: dict, say: str) -> list[str]:
    words = {norm(w) for t in parse_say(say, i) for w in t.spoken}
    bad: list[str] = []
    t = card.get("type")

    def need(cond: bool, msg: str) -> None:
        if not cond:
            bad.append(f"beat {i + 1} ({t}): {msg}")

    def short(text: str, n: int, what: str) -> None:
        need(len(text) <= n, f"{what} '{text[:40]}' longer than {n} characters")

    if t == "title":
        need(bool(card.get("headline")), "needs a headline")
        for ln in str(card.get("headline", "")).split("\n"):
            short(ln, 16, "headline line")
    elif t in ("stat", "alert", "ring"):
        need(bool(card.get("value")), "needs a value")
        short(str(card.get("value", "")), 9, "value")
        if t == "ring":
            need(0 <= float(card.get("sweep", 1)) <= 1, "sweep must be 0-1")
    elif t == "list":
        need(2 <= len(card.get("items", [])) <= 4, "needs 2-4 items")
    elif t == "pairs":
        need(2 <= len(card.get("items", [])) <= 3, "needs 2-3 pairs")
    elif t == "compare":
        need(bool(card.get("left", {}).get("rows")) and bool(card.get("right", {}).get("rows")), "both sides need rows")
    elif t == "bars":
        items = card.get("items", [])
        need(2 <= len(items) <= 4, "needs 2-4 bars")
        need(all(float(x.get("value", 0)) > 0 for x in items), "bar values must be > 0")
    elif t in ("equation", "timeline"):
        need(3 <= len(card.get("parts", [])) <= 7, "needs 3-7 parts")
        if t == "timeline":
            need(bool(card.get("left", {}).get("value")) and bool(card.get("right", {}).get("value")),
                 "left and right need values")
    elif t == "grid":
        cells = int(card.get("cols", 0)) * int(card.get("rows", 0))
        need(4 <= cells <= 40, "cols x rows must be 4-40")
        need(0 <= int(card.get("fill", 0)) <= cells, "fill must fit the grid")
    # cue words must be spoken in this beat; a wrong cue is dropped rather than failing the script
    for holder in [card, *card.get("items", []), *card.get("parts", [])]:
        for key in ("cue", "to_cue"):
            if isinstance(holder, dict) and holder.get(key) and norm(holder[key].split()[0]) not in words:
                log.info(f"writer: beat {i + 1}: dropping cue {holder[key]!r} (not spoken in the beat)")
                holder.pop(key)
    return bad


def build_spec(row: dict, data: dict, preset: str) -> tuple[dict, list[str]]:
    beats = [{"say": b["say"].strip(), "card": _clean(b["card"])} for b in data["beats"]]
    spec = {
        "slug": row["slug"], "title": data["title"], "series": data["series"],
        "voice": {"engine": "kokoro", "name": data["voice"], "speed": 1.0,
                  "lang": "en-gb" if data["voice"].startswith("b") else "en-us"},
        "beats": beats, "style": style_for(preset),
        "post": {"title": data["post"]["title"], "description": data["post"]["description"],
                 "hashtags": data["post"]["hashtags"], "sources": data["post"]["fact_notes"]},
        "generated": {"by": MODEL, "at": time.strftime("%Y-%m-%d %H:%M:%S"), "preset": preset,
                      "review": "required"},
    }
    problems = validate(spec)
    types = [b["card"].get("type") for b in beats]
    if types and max(types.count(x) for x in set(types)) > 2:
        problems.append("a card type is used more than twice")
    for i, b in enumerate(beats):
        try:
            problems += card_problems(i, b["card"], b["say"])
        except (ValueError, TypeError) as e:
            problems.append(f"beat {i + 1}: {e}")
    words = sum(len(t.spoken) for i, b in enumerate(beats) for t in parse_say(b["say"], i)) if not problems else 0
    if words and not 75 <= words <= 115:
        problems.append(f"{words} spoken words; aim for 85-105")
    return spec, problems


# --------------------------------------------------------------------------- API
def available() -> tuple[bool, str]:
    if os.environ.get("SCRIPT_WRITER", "auto").lower() == "none":
        return False, "SCRIPT_WRITER=none"
    if importlib.util.find_spec("anthropic") is None:
        return False, "the anthropic package is not installed"
    profile_dir = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "anthropic"
    if not (os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")
            or os.environ.get("ANTHROPIC_PROFILE") or profile_dir.is_dir()):
        return False, "no Anthropic credentials (ANTHROPIC_API_KEY or `ant auth login`)"
    return True, f"Claude ({MODEL})"


def _ask(client, messages: list[dict]):
    import anthropic
    try:
        return client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",                      # re-run on a fallback model if a request is declined
            output_config={"effort": "high", "format": {"type": "json_schema", "schema": SCHEMA}},
            system=SYSTEM,
            messages=messages,
        )
    except anthropic.BadRequestError as e:
        raise RuntimeError(f"Claude API rejected the request: {e.message}") from e
    except anthropic.AuthenticationError as e:
        raise RuntimeError("Claude API: invalid credentials") from e
    except anthropic.PermissionDeniedError as e:
        raise RuntimeError("Claude API: credentials lack permission for this model") from e
    except anthropic.RateLimitError as e:
        raise RuntimeError("Claude API: still rate limited after retries") from e
    except anthropic.APIStatusError as e:
        raise RuntimeError(f"Claude API error {e.status_code}: {e.message}") from e
    except anthropic.APIConnectionError as e:
        raise RuntimeError("Claude API: network error") from e


def write_spec(row: dict, attempts: int = 3) -> Path | None:
    """Generate, validate and save specs/<slug>.json for a row; None if it never validates."""
    import anthropic
    client = anthropic.Anthropic()
    preset = pick_preset(str(row.get("id", "0")))
    taken = sorted({json.loads(p.read_text()).get("title", "") for p in SPECS.glob("*.json")})
    prompt = (f"Topic: {row['topic']}\nSlug: {row['slug']}\n"
              + (f"Notes from the editor: {row['notes']}\n" if row.get("notes") else "")
              + f"Existing videos (do not repeat their angle): {'; '.join(taken) or 'none'}\n"
              "Write the video.")
    messages: list[dict] = [{"role": "user", "content": prompt}]
    for attempt in range(1, attempts + 1):
        resp = _ask(client, messages)
        log.info(f"writer: {row['slug']} attempt {attempt}: stop={resp.stop_reason} "
                 f"tokens in/out={resp.usage.input_tokens}/{resp.usage.output_tokens} request={resp._request_id}")
        if resp.stop_reason == "refusal":
            details = getattr(resp, "stop_details", None)
            cat = details.category if details else None
            log.warning(f"writer: {row['slug']}: request declined (category {cat}); leaving the row for a human")
            return None
        if resp.stop_reason == "max_tokens":
            log.warning(f"writer: {row['slug']}: output hit max_tokens; retrying")
            continue
        text = next((b.text for b in resp.content if b.type == "text"), "")
        try:
            data = json.loads(text)
            spec, problems = build_spec(row, data, preset)
        except (json.JSONDecodeError, KeyError, TypeError, ValueError) as e:
            problems, spec = [f"unusable output: {e}"], None
        if not problems and spec is not None:
            path = SPECS / f"{row['slug']}.json"
            write_json(path, spec)
            log.info(f"writer: wrote {path.name} (preset {preset}); human review required before posting")
            return path
        log.warning(f"writer: {row['slug']} attempt {attempt} invalid: {'; '.join(problems)[:400]}")
        # pass the whole reply back (thinking blocks included, unchanged), then the fixes needed
        messages = messages + [{"role": "assistant", "content": resp.content},
                               {"role": "user", "content": "Fix these problems and return the whole JSON again:\n- "
                                + "\n- ".join(problems)}]
    return None


_SLUG = re.compile(r"[^a-z0-9]+")


def slugify(topic: str) -> str:
    return _SLUG.sub("-", topic.lower()).strip("-")[:40].strip("-") or "video"
