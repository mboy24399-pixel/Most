"""Script writer: turns a topics.csv row with no spec into specs/<slug>.json, and keeps the
queue stocked with new topics.

Providers (SCRIPT_WRITER=auto, the default, uses the first one that is configured):
  gemini  Google Gemini API on its FREE tier: set GEMINI_API_KEY (a free key from Google AI Studio).
          The best free Flash model is picked from the live model list, falling back to Flash-Lite
          when a model's free daily quota is used up.
  claude  Anthropic API (paid): ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
  none    SCRIPT_WRITER=none: rows lacking a spec are marked needs_script and skipped.

The model writes only the content (beats, card text, post copy, fact notes) to a strict JSON
schema; the look (fonts, colours, music, caption style) comes from a rotating preset so videos
differ from each other. Every spec is validated before use and tagged "review": "required".
"""
from __future__ import annotations

import contextlib
import copy
import http.client
import importlib.util
import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

from .spec import norm, parse_say, validate
from .util import SPECS, log, write_json

CLAUDE_MODEL = os.environ.get("SCRIPT_MODEL", "claude-opus-5-5")
MODEL = CLAUDE_MODEL                       # kept for older imports
VOICES = ["af_heart", "af_bella", "am_michael", "am_fenrir", "am_puck", "bf_emma", "bm_george"]
# Every video uses one narrator: a steady voice is part of the page's identity, and af_heart is the
# clearest Kokoro voice (grade A in Kokoro's VOICES.md; most others are C or C+).
BRAND_VOICE = "af_heart"
VOICE_SPEED = 1.0                          # af_heart at 1.0 speaks ~2.7 words/s: a brisk short-form pace

GEMINI_API = "https://generativelanguage.googleapis.com/v1beta"
# Free-tier text models, best first. Used after the live list (see gemini_models) or when it cannot
# be read. Flash has a small free daily quota; Flash-Lite a much larger one.
GEMINI_MODELS = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash",
                 "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-2.5-flash-lite"]
_NOT_TEXT = re.compile(r"tts|live|image|audio|embed|omni|transcri|decision|robot|computer|native|vision|"
                       r"nano|veo|imagen|exp", re.I)
_DECLINED = {"SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY"}
_models_cache: list[str] | None = None
_dead_models: set[str] = set()             # free quota used up / not available: skipped for the rest of the run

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
    # Engine v3 themes
    "ink-gold": {
        "theme": {"bg_top": "#0C0B08", "bg_bottom": "#1D1A11", "accent": "#F5C542", "text": "#FFF8E7",
                  "muted": "#B3A68A", "font_head": "ArchivoBlack-Regular.ttf", "font_body": "Poppins-SemiBold.ttf",
                  "pattern": "lines", "panel": "glass", "header": "solid", "radius": 22, "glows": 2},
        "captions": {"font": "Poppins-Black.ttf", "size": 78, "mode": "box", "max_words": 3, "y": 1390,
                     "upper": True, "progress": {"y": 0, "h": 8}},
        "music": "warm", "motion": "push"},
    "deep-violet": {
        "theme": {"bg_top": "#0B0820", "bg_bottom": "#1C1240", "accent": "#B388FF", "text": "#F7F2FF",
                  "muted": "#A99CC9", "font_head": "Montserrat-Black.ttf", "font_body": "Montserrat-Bold.ttf",
                  "pattern": "stars", "panel": "glass", "header": "pill", "radius": 30, "glows": 3},
        "captions": {"font": "Montserrat-ExtraBold.ttf", "size": 80, "mode": "pop", "max_words": 2, "y": 1370,
                     "upper": True},
        "music": "calm", "motion": "breathe"},
    "ocean-cyan": {
        "theme": {"bg_top": "#031419", "bg_bottom": "#08303A", "accent": "#2FE6E6", "text": "#ECFEFF",
                  "muted": "#8FB8BE", "font_head": "Anton-Regular.ttf", "font_body": "Poppins-SemiBold.ttf",
                  "pattern": "dots", "panel": "glass", "header": "plain", "radius": 26, "glows": 2},
        "captions": {"font": "Poppins-ExtraBold.ttf", "size": 78, "mode": "color", "max_words": 3, "y": 1395,
                     "upper": True, "progress": {"y": 0, "h": 8}},
        "music": "bright", "motion": "pull"},
    "crimson-night": {
        "theme": {"bg_top": "#120607", "bg_bottom": "#2A0D12", "accent": "#FF4D5E", "text": "#FFF1F2",
                  "muted": "#C29AA0", "font_head": "Montserrat-Black.ttf", "font_body": "Poppins-SemiBold.ttf",
                  "pattern": "arcs", "panel": "glass", "header": "pill", "radius": 28, "glows": 3},
        "captions": {"font": "Poppins-Black.ttf", "size": 78, "mode": "box", "max_words": 2, "y": 1380,
                     "upper": True},
        "music": "drive", "motion": "push"},
    "teal-ember": {
        "theme": {"bg_top": "#06131A", "bg_bottom": "#0C2730", "accent": "#FF8A3D", "text": "#F2FAF9",
                  "muted": "#8FAAA8", "font_head": "ArchivoBlack-Regular.ttf", "font_body": "Montserrat-Bold.ttf",
                  "pattern": "lines", "panel": "stripe", "header": "solid", "radius": 20, "glows": 2},
        "captions": {"font": "Montserrat-ExtraBold.ttf", "size": 76, "mode": "color", "max_words": 3, "y": 1400,
                     "upper": True, "progress": {"y": 0, "h": 9}},
        "music": "drive", "motion": "breathe"},
}
# The finishing look of each theme (motion engine): bloom, light leaks, colour grade (motion/fx.js LOOKS),
# preferred living backgrounds and transitions.
LOOKS: dict[str, dict] = {
    "navy-mint": {"name": "cold", "bg": ["circuit", "cells", "grid", "matrix"]},
    "midnight-sky": {"name": "neon", "bg": ["warp", "bokeh", "aurora", "gyroid"]},
    "charcoal-amber": {"name": "warm", "bg": ["rays", "turing", "mesh", "dots"]},
    "plum-coral": {"name": "punch", "bg": ["ink", "aurora", "bokeh", "cells"]},
    "forest-lime": {"name": "film", "bg": ["life", "dots", "grid", "turing"]},
    "slate-sky": {"name": "clean", "bg": ["mesh", "circuit", "rays", "cells"]},
    "ink-gold": {"name": "warm", "bg": ["ink", "rays", "gyroid", "mesh"]},
    "deep-violet": {"name": "neon", "bg": ["gyroid", "warp", "aurora", "bokeh"]},
    "ocean-cyan": {"name": "cold", "bg": ["cells", "turing", "matrix", "circuit"]},
    "crimson-night": {"name": "punch", "bg": ["ink", "grid", "matrix", "rays"]},
    "teal-ember": {"name": "film", "bg": ["turing", "life", "mesh", "dots"]},
}
# Series with a signature look: the same theme, background family and cut style every time, so a viewer
# knows the series from the first frame.
SERIES_LOOKS: dict[str, dict] = {
    "ai myth vs fact": {"preset": "crimson-night", "look": {"bg": ["ink", "grid"], "transitionsGL": ["rgbsplit", "luma", "zoomblur", "whip"]}},
    "how it works in 30s": {"preset": "ocean-cyan", "look": {"bg": ["cells", "circuit"], "transitionsGL": ["cube", "zoomblur", "ink", "morph"]}},
    "scam alert": {"preset": "ink-gold", "look": {"name": "punch", "bg": ["matrix", "grid"], "transitionsGL": ["rgbsplit", "whip", "zoomblur", "luma"]}},
    "tech you use daily": {"preset": "teal-ember", "look": {"bg": ["mesh", "turing"], "transitionsGL": ["curl", "cube", "whip", "zoomblur"]}},
    "ai news explained": {"preset": "deep-violet", "look": {"bg": ["gyroid", "warp"], "transitionsGL": ["zoomblur", "luma", "ink", "morph"]}},
}


def series_preset(series: str) -> str | None:
    return (SERIES_LOOKS.get(str(series or "").strip().lower()) or {}).get("preset")


def pick_preset(row_id: str) -> str:
    """Rotate presets so consecutive videos never share a look."""
    names = sorted(PRESETS)
    try:
        return names[int(row_id) % len(names)]
    except ValueError:
        return names[sum(map(ord, row_id)) % len(names)]


def style_for(preset: str, series: str = "") -> dict:
    """A preset's full style; a signature series overrides the theme and adds its own look."""
    sig = SERIES_LOOKS.get(str(series or "").strip().lower())
    if sig:
        preset = sig["preset"]
    p = copy.deepcopy(PRESETS[preset])
    look = {**copy.deepcopy(LOOKS.get(preset, {})), **copy.deepcopy(sig["look"] if sig else {})}
    return {"theme": p["theme"], "captions": p["captions"], "music": copy.deepcopy(_MUSIC[p["music"]]),
            "sfx": {"enabled": True, "band": [400, 3800]}, "mix": {"music_db": -20, "sfx_db": -27},
            "motion": p["motion"], "beat_gap": 0.18, "look": look}


# --------------------------------------------------------------------------- output schema
def _obj(props: dict) -> dict:
    """Strict object: every field required (empty string / list means "not used")."""
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


S, B, N = {"type": "string"}, {"type": "boolean"}, {"type": "number"}
I = {"type": "integer"}


def _arr(item: dict) -> dict:
    return {"type": "array", "items": item}


# icon names drawn by motion/icons.js (a test keeps the two lists in sync)
ICON_NAMES = ["phone", "laptop", "screen", "wifi", "lock", "unlock", "key", "chip", "cloud", "battery", "globe", "satellite", "brain", "robot", "camera", "image", "mic", "shield", "warning", "search", "chat", "code", "database", "server", "user", "users", "eye", "bolt", "clock", "check", "cross", "star", "gear", "signal", "bluetooth", "pin", "file", "zip", "mail", "bug", "speaker", "link", "fingerprint", "sparkle", "download", "upload", "bulb", "memory", "disk", "play", "headphones", "sun", "moon", "heart", "hash", "trash", "router", "lightning", "ai", "target", "layers"]
ICON = {"type": "string", "enum": ICON_NAMES}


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
    # Motion Engine v2 scenes
    _obj({"type": {"const": "chat"}, "user": S, "ai": S, "verdict": S, "good": B, "cue": S}),
    _obj({"type": {"const": "lock"}, "plain": S, "cipher": S, "label": S, "sub": S, "unlock": B, "cue": S}),
    _obj({"type": {"const": "flow"}, "title": S, "steps": _arr(_obj({"icon": ICON, "label": S, "cue": S})),
          "packet": S, "note": S}),
    _obj({"type": {"const": "icons"}, "title": S, "items": _arr(_obj({"icon": ICON, "label": S, "cue": S})), "footer": S}),
    _obj({"type": {"const": "code"}, "title": S, "lines": _arr(S), "note": S}),
    _obj({"type": {"const": "neural"}, "label": S, "sub": S, "input": S, "output": S}),
    _obj({"type": {"const": "globe"}, "label": S, "sub": S}),
    _obj({"type": {"const": "chip"}, "core": S, "label": S, "sub": S}),
    _obj({"type": {"const": "phone"}, "app": S, "lines": _arr(S), "label": S, "icon": ICON}),
    _obj({"type": {"const": "wave"}, "label": S, "sub": S}),
    _obj({"type": {"const": "kinetic"}, "text": S, "accent": S}),
    _obj({"type": {"const": "reveal"}, "word": S, "label": S, "sub": S, "cue": S}),
]
CARD_SCHEMAS_V2 = list(CARD_SCHEMAS)
DEVICE = {"type": "string", "enum": ["phone", "laptop", "chip", "server", "satellite"]}
PLACE = _obj({"name": S, "cue": S})
CARD_SCHEMAS += [
    # Motion Engine v3 scenes: real 3D, physics, particles, whiteboard, maps, data stories, tech mock-ups
    _obj({"type": {"const": "device3d"}, "device": DEVICE, "screen": S, "label": S, "sub": S, "cue": S}),
    _obj({"type": {"const": "globe3d"}, "label": S, "places": _arr(PLACE), "arcs": B, "sub": S, "cue": S}),
    _obj({"type": {"const": "bars3d"}, "title": S, "items": _arr(_obj({"label": S, "value": N, "display": S, "cue": S})), "note": S}),
    _obj({"type": {"const": "text3d"}, "text": S, "sub": S, "cue": S}),
    _obj({"type": {"const": "collapse"}, "title": S, "blocks": _arr(S), "cue": S, "result": S}),
    _obj({"type": {"const": "pile"}, "title": S, "item": ICON, "count": I, "display": S, "label": S}),
    _obj({"type": {"const": "dominoes"}, "items": _arr(S), "cue": S, "result": S}),
    _obj({"type": {"const": "swarm"}, "text": S, "sub": S, "cue": S}),
    _obj({"type": {"const": "warp"}, "text": S, "sub": S, "cue": S}),
    _obj({"type": {"const": "whiteboard"}, "title": S, "items": _arr(_obj({"icon": ICON, "label": S, "cue": S})), "arrows": B}),
    _obj({"type": {"const": "scribble"}, "text": S, "mark": S, "note": S, "cue": S}),
    _obj({"type": {"const": "map"}, "title": S, "countries": _arr(S), "places": _arr(PLACE), "label": S, "cue": S}),
    _obj({"type": {"const": "route"}, "from": S, "to": S, "label": S, "mode": {"type": "string", "enum": ["plane", "packet"]}, "cue": S}),
    _obj({"type": {"const": "race"}, "title": S, "periods": _arr(S), "items": _arr(_obj({"label": S, "values": _arr(N)})), "unit": S}),
    _obj({"type": {"const": "line"}, "title": S, "points": _arr(_obj({"x": S, "y": N})), "display": S, "label": S, "cue": S}),
    _obj({"type": {"const": "donut"}, "title": S, "items": _arr(_obj({"label": S, "value": N, "cue": S})), "center": S}),
    _obj({"type": {"const": "scale"}, "title": S, "items": _arr(_obj({"label": S, "value": N, "display": S, "cue": S})), "note": S}),
    _obj({"type": {"const": "terminal"}, "title": S, "lines": _arr(S)}),
    _obj({"type": {"const": "diff"}, "title": S, "removed": _arr(S), "added": _arr(S), "note": S, "cue": S}),
    _obj({"type": {"const": "sort"}, "title": S, "label": S}),
    _obj({"type": {"const": "network"}, "from": _obj({"icon": ICON, "label": S}), "to": _obj({"icon": ICON, "label": S}),
          "packet": S, "hops": I, "label": S, "cue": S}),
    _obj({"type": {"const": "hardware"}, "title": S, "parts": _arr(_obj({"icon": ICON, "label": S, "value": S})), "note": S, "cue": S}),
    _obj({"type": {"const": "mockui"}, "app": S, "steps": _arr(_obj({"label": S, "cue": S})), "result": S}),
    _obj({"type": {"const": "search"}, "query": S, "results": _arr(S), "flag": I, "label": S, "cue": S}),
    _obj({"type": {"const": "meter"}, "label": S, "value": N, "display": S, "zones": _arr(S), "cue": S}),
    _obj({"type": {"const": "quiz"}, "question": S, "options": _arr(S), "answer": I, "verdict": S, "cue": S}),
    _obj({"type": {"const": "typo"}, "text": S, "accent": S}),
]
def _schema(cards: list) -> dict:
    return _obj({
        "title": S,
        "series": S,
        "voice": {"type": "string", "enum": [BRAND_VOICE]},
        "example": S,
        "loop": _obj({"question": S, "payoff_beat": I}),
        "beats": _arr(_obj({"say": S, "card": {"anyOf": cards}, "broll": S})),
        "post": _obj({"title": S, "description": S, "hashtags": _arr(S), "fact_notes": _arr(S)}),
    })


SCHEMA_V2 = _schema(CARD_SCHEMAS_V2)   # the smaller schema, for a model that rejects the full one
SCHEMA = _schema(CARD_SCHEMAS)

SYSTEM = """You write scripts for original 40-45 second vertical explainer videos (faceless: animated 3D \
text cards, AI voiceover, word-by-word captions). You return one JSON object that matches the schema.

Script rules
- 9 to 11 beats, one idea each and at most 15 spoken words per beat, so the picture changes every few
  seconds. 105 to 120 spoken words in total (about 42 seconds). Short sentences, spoken style.
- Beat 1 is the hook. It must land in the first two seconds, so keep it to 10 words (11 at most) and make
  it specific and surprising: a concrete fact, a popular belief that turns out to be wrong, or an everyday
  moment the viewer knows. Never open with a greeting, the topic's name, "In this video", or a broad
  question such as "Why do AI chatbots lie?". When the request gives a chosen hook, beat 1 says it.
- Beat 2 starts paying the hook off straight away with the first real piece of the answer.
- Open loop: the hook makes the viewer want one answer. Write that question in loop.question, answer it
  in a middle beat and give that beat's number in loop.payoff_beat (never beat 1 or the last beat).
- Pattern interrupts: about every second beat after the hook (at least three of them) uses a scene that
  breaks the rhythm: quiz, device3d, globe3d, map, route, whiteboard, scribble, collapse, dominoes,
  pile, warp, swarm, text3d, bars3d, reveal or alert.
- Build the explanation around one concrete example the viewer can picture (a real situation, a real kind
  of app or device) and name it in "example". Cards show that example; never placeholder labels such as
  "Word A" or "Item 1".
- Use plain words a 14-year-old knows; explain a technical term in the same sentence or leave it out.
- No engagement bait ("watch till the end", "comment below", "follow for part two").
- Keep the pull going: end each beat on something the next beat pays off (a small question, a twist, a
  number about to be explained), so there is never a slow moment.
- The last beat is the takeaway: one concrete thing the viewer can do or remember, and it calls back to
  the hook by reusing its key word, so the end loops into the start.
- Every claim must be well established and checkable. No medical, legal or financial advice; no
  invented statistics. If you are not sure of a number, leave it out. Use at most two numbers in the
  whole script, and skip technical figures that are hard to state exactly (frequencies, data or symbol
  rates, speeds, versions): a plain, clearly true comparison explains better. In post.fact_notes give one line
  per number or claim used, with the arithmetic or its source (an organisation or document a checker can
  find, e.g. "FTC consumer alert on gift card scams"), for a human checker. Every number on screen needs
  a note that repeats that number.
- Write in your own words. Do not quote or closely paraphrase any article, book or video. A named
  person's published idea may be mentioned with attribution (e.g. "David Allen's two-minute rule").
- Markup inside "say": write [display|spoken] when a number or symbol should be shown one way and read
  another, e.g. [72|seventy two], [24%|twenty four percent], [$10K|ten thousand dollars]. Otherwise write
  numbers as words. Mark at most one word per beat as *emphasis*. No other markup, no emoji.

Card rules (one card per beat; it shows that beat's idea)
- Use at least six different card types and no type more than twice. Beat 1 is a title, stat, ring or
  kinetic card whose words state the hook, so it reads in the first second even with the sound off.
- Pick the card that shows the idea: chat for chatbots, lock for encryption and passwords, flow for data
  moving between devices, chip for hardware, globe for the internet or GPS, phone for apps, messages and
  scams, code for files and commands, neural for how AI learns, reveal for images and pixels, icons for
  2-4 tips or parts. The richer scenes are even better when they fit: device3d (a real 3D device),
  globe3d / map / route for places, whiteboard / scribble for explaining, collapse / dominoes / pile for
  cause and effect or quantity, race / line / donut / scale / bars3d for real numbers, terminal / diff /
  sort / network / hardware / search / mockui / meter for how tech works, quiz for myth vs fact,
  swarm / warp / text3d / typo for a punchy word. Use two or three of these per script.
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
- chat: an AI chat window: user (the question, under 70 characters), ai (the reply, under 120 characters),
  verdict (a 1-3 word stamp such as "MADE UP"), good (true when the reply is right).
- lock: plain (under 16 characters) scrambles into cipher (random-looking, similar length) as a padlock
  closes; label and sub. unlock=true shows the opposite: a password being cracked as the lock springs open.
- flow: 2-4 steps, each an icon and a 1-2 word label, joined by arrows; packet (1-2 words) travels along.
- icons: 2-4 big icons with 1-3 word labels; footer is a short punchline.
- code: a terminal: 2-5 short lines (under 36 characters) typed out: commands, file sizes, tiny code.
- neural: a neural network firing; input and output are 1-2 word labels.
- globe: a 3D globe with satellites and data arcs; label and sub.
- chip: a glowing processor; core is 2-5 characters ("CPU", "GPU", "AI", "RAM"); label and sub.
- phone: a phone with 1-3 messages popping out ("Bank: your code is 4821"); label below; icon on them.
- wave: an animated sound or radio wave; label and sub.
- kinetic: 3-8 words of big kinetic typography; accent is one of those words to highlight.
- reveal: a word of up to 8 letters forms out of random pixels, like an AI image appearing from noise.
- device3d: a real 3D device turning: device is phone, laptop, chip, server or satellite; screen is
  0-8 characters shown on it ("SCAM?", "AI", "CPU"); label is the heading, sub a short line.
- globe3d: a 3D Earth turns to 1-3 places (city or country names in English) with pins; arcs=true
  draws flight arcs between them; label heading, sub short line.
- bars3d: 2-5 glossy 3D columns of real values; display is the text on top ("7x", "2.1B").
- text3d: one word of up to 10 letters as a solid 3D block the camera swings around; sub a short line.
- collapse: a tower of 3-6 blocks (1-2 word labels) knocked down when "cue" is spoken; result is the
  stamp afterwards ("HACKED"). For one weak point bringing everything down.
- pile: up to 40 items (icon) pour into a jar while display counts up ("500 hours"); label below.
- dominoes: 3-6 dominoes with 1-2 word labels fall in a chain starting on "cue"; result is the takeaway.
- swarm: hundreds of particles fly together into a word of up to 10 letters; sub a short line.
- warp: hyperspace streaks; a word of up to 10 letters flies out on "cue". For speed.
- whiteboard: a pale board; 1-3 doodles (icon) drawn with a marker, each with a 1-3 word handwritten
  label; arrows=true joins them with hand-drawn arrows; title is written on top.
- scribble: a statement (under 40 characters) with one word (mark) circled by a marker and a
  handwritten note (under 24 characters) pointing at it. Great for correcting a myth.
- map: a globe turns and zooms to a region; countries are ISO codes ("USA", "TWN") or English names
  that light up; places are cities that get pins; label is a short footer.
- route: an arc flies between two cities (from, to); mode plane or packet; label is the time or
  distance ("~0.1 s").
- race: a bar-chart race over 2-4 periods ("2015", "2020", "2025"); 3-5 items, each with one value per
  period; unit is shown after values ("B" for billions). Only real, checkable numbers.
- line: a line grows over 3-8 points (x label, y number) and lands on display; label is the source or
  unit. Only real, checkable numbers.
- donut: 2-4 slices (label, value) of one whole; center is the big text inside ("100%", "1 IN 3").
- scale: 2-4 things side by side by real size (value), the camera pulling back for each bigger one;
  display is the shown size ("1 KB", "1 GB"). Great for "how big is it".
- terminal: 2-6 lines; lines starting "$ " are typed commands, the others are output (under 40
  characters each).
- diff: code before and after: 1-3 removed lines struck out, 1-3 added lines typed (under 36
  characters); note is a short takeaway.
- sort: bars sorting themselves with rising tones; title (e.g. "Bubble sort") and label for the counter.
- network: a packet hops through 2-4 routers (hops) from one device (icon, label) to another.
- hardware: 2-4 parts (icon, label, value like "3 GB/s") with data flowing between them; the slowest
  lights up red on "cue"; note is the takeaway.
- mockui: a generic phone settings screen; a pointer taps 1-4 steps (short labels) and their switches
  turn on; result is a short confirmation ("PROTECTED"). Never a real app's name or look.
- search: a search bar types the query; 2-4 results appear (under 38 characters); flag is the index of
  the result marked with label ("AD", "FAKE"), or -1.
- meter: a gauge swings to value (0 to 1) across 2-3 zones ("weak", "okay", "strong"); display is the
  word or number shown.
- quiz: a question (under 70 characters), two options, answer 0 or 1, a countdown, then the reveal;
  verdict is the stamp ("MYTH", "FACT"). A pattern interrupt mid-video.
- typo: 2-9 words of kinetic typography, each word arriving its own way as it is spoken; accent is the
  key word.
- Icon names: phone, laptop, screen, wifi, lock, unlock, key, chip, cloud, battery, globe, satellite,
  brain, robot, camera, image, mic, shield, warning, search, chat, code, database, server, user, users,
  eye, bolt, clock, check, cross, star, gear, signal, bluetooth, pin, file, zip, mail, bug, speaker,
  link, fingerprint, sparkle, download, upload, bulb, memory, disk, play, headphones, sun, moon, heart,
  hash, trash, router, lightning, ai, target, layers.

Footage: "broll" is optional real stock video behind a beat. For beat 1 and at most one other beat, give
2-4 plain words for a shot that fits (people, hands, devices, places, e.g. "person scrolling phone at
night"); never a brand, a logo, a famous person or on-screen text. Use "" for the other beats.

Post: title under 70 characters; description of 2-3 sentences that adds value (no clickbait);
4-6 lowercase hashtags including #shorts. The series is a 1-3 word channel segment name."""


# --------------------------------------------------------------------------- validation
# The writer prompt before the content brain: used for rows without a series (and the before/after test).
LEGACY_SYSTEM = """You write scripts for original 40-45 second vertical explainer videos (faceless: animated 3D \
text cards, AI voiceover, word-by-word captions). You return one JSON object that matches the schema.

Script rules
- 9 to 11 beats, one idea each and at most 15 spoken words per beat, so the picture changes every few
  seconds. 105 to 120 spoken words in total (about 42 seconds). Short sentences, spoken style.
- Beat 1 is the hook. It must land in the first two seconds, so keep it to 10 words and make it specific
  and surprising: a concrete fact, a popular belief that turns out to be wrong, or an everyday moment the
  viewer knows. Never open with a greeting, the topic's name, "In this video", or a broad question such
  as "Why do AI chatbots lie?".
- Beat 2 starts paying the hook off straight away with the first real piece of the answer.
- Build the explanation around one concrete example the viewer can picture (a real situation, a real kind
  of app or device). Cards show that example; never placeholder labels such as "Word A" or "Item 1".
- Use plain words a 14-year-old knows; explain a technical term in the same sentence or leave it out.
- No engagement bait ("watch till the end", "comment below", "follow for part two").
- Keep the pull going: end each beat on something the next beat pays off (a small question, a twist, a
  number about to be explained), so there is never a slow moment.
- The last beat is the takeaway: one concrete thing the viewer can do or remember.
- Every claim must be well established and checkable. No medical, legal or financial advice; no
  invented statistics. If you are not sure of a number, leave it out. Use at most two numbers in the
  whole script, and skip technical figures that are hard to state exactly (frequencies, data or symbol
  rates, speeds, versions): a plain, clearly true comparison explains better. In post.fact_notes give one line
  per number or claim used, with the arithmetic or the reference it comes from, for a human checker.
- Write in your own words. Do not quote or closely paraphrase any article, book or video. A named
  person's published idea may be mentioned with attribution (e.g. "David Allen's two-minute rule").
- Markup inside "say": write [display|spoken] when a number or symbol should be shown one way and read
  another, e.g. [72|seventy two], [24%|twenty four percent], [$10K|ten thousand dollars]. Otherwise write
  numbers as words. Mark at most one word per beat as *emphasis*. No other markup, no emoji.

Card rules (one card per beat; it shows that beat's idea)
- Use at least six different card types and no type more than twice. Beat 1 is a title, stat, ring or
  kinetic card whose words state the hook, so it reads in the first second even with the sound off.
- Pick the card that shows the idea: chat for chatbots, lock for encryption and passwords, flow for data
  moving between devices, chip for hardware, globe for the internet or GPS, phone for apps, messages and
  scams, code for files and commands, neural for how AI learns, reveal for images and pixels, icons for
  2-4 tips or parts. The richer scenes are even better when they fit: device3d (a real 3D device),
  globe3d / map / route for places, whiteboard / scribble for explaining, collapse / dominoes / pile for
  cause and effect or quantity, race / line / donut / scale / bars3d for real numbers, terminal / diff /
  sort / network / hardware / search / mockui / meter for how tech works, quiz for myth vs fact,
  swarm / warp / text3d / typo for a punchy word. Use two or three of these per script.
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
- chat: an AI chat window: user (the question, under 70 characters), ai (the reply, under 120 characters),
  verdict (a 1-3 word stamp such as "MADE UP"), good (true when the reply is right).
- lock: plain (under 16 characters) scrambles into cipher (random-looking, similar length) as a padlock
  closes; label and sub. unlock=true shows the opposite: a password being cracked as the lock springs open.
- flow: 2-4 steps, each an icon and a 1-2 word label, joined by arrows; packet (1-2 words) travels along.
- icons: 2-4 big icons with 1-3 word labels; footer is a short punchline.
- code: a terminal: 2-5 short lines (under 36 characters) typed out: commands, file sizes, tiny code.
- neural: a neural network firing; input and output are 1-2 word labels.
- globe: a 3D globe with satellites and data arcs; label and sub.
- chip: a glowing processor; core is 2-5 characters ("CPU", "GPU", "AI", "RAM"); label and sub.
- phone: a phone with 1-3 messages popping out ("Bank: your code is 4821"); label below; icon on them.
- wave: an animated sound or radio wave; label and sub.
- kinetic: 3-8 words of big kinetic typography; accent is one of those words to highlight.
- reveal: a word of up to 8 letters forms out of random pixels, like an AI image appearing from noise.
- device3d: a real 3D device turning: device is phone, laptop, chip, server or satellite; screen is
  0-8 characters shown on it ("SCAM?", "AI", "CPU"); label is the heading, sub a short line.
- globe3d: a 3D Earth turns to 1-3 places (city or country names in English) with pins; arcs=true
  draws flight arcs between them; label heading, sub short line.
- bars3d: 2-5 glossy 3D columns of real values; display is the text on top ("7x", "2.1B").
- text3d: one word of up to 10 letters as a solid 3D block the camera swings around; sub a short line.
- collapse: a tower of 3-6 blocks (1-2 word labels) knocked down when "cue" is spoken; result is the
  stamp afterwards ("HACKED"). For one weak point bringing everything down.
- pile: up to 40 items (icon) pour into a jar while display counts up ("500 hours"); label below.
- dominoes: 3-6 dominoes with 1-2 word labels fall in a chain starting on "cue"; result is the takeaway.
- swarm: hundreds of particles fly together into a word of up to 10 letters; sub a short line.
- warp: hyperspace streaks; a word of up to 10 letters flies out on "cue". For speed.
- whiteboard: a pale board; 1-3 doodles (icon) drawn with a marker, each with a 1-3 word handwritten
  label; arrows=true joins them with hand-drawn arrows; title is written on top.
- scribble: a statement (under 40 characters) with one word (mark) circled by a marker and a
  handwritten note (under 24 characters) pointing at it. Great for correcting a myth.
- map: a globe turns and zooms to a region; countries are ISO codes ("USA", "TWN") or English names
  that light up; places are cities that get pins; label is a short footer.
- route: an arc flies between two cities (from, to); mode plane or packet; label is the time or
  distance ("~0.1 s").
- race: a bar-chart race over 2-4 periods ("2015", "2020", "2025"); 3-5 items, each with one value per
  period; unit is shown after values ("B" for billions). Only real, checkable numbers.
- line: a line grows over 3-8 points (x label, y number) and lands on display; label is the source or
  unit. Only real, checkable numbers.
- donut: 2-4 slices (label, value) of one whole; center is the big text inside ("100%", "1 IN 3").
- scale: 2-4 things side by side by real size (value), the camera pulling back for each bigger one;
  display is the shown size ("1 KB", "1 GB"). Great for "how big is it".
- terminal: 2-6 lines; lines starting "$ " are typed commands, the others are output (under 40
  characters each).
- diff: code before and after: 1-3 removed lines struck out, 1-3 added lines typed (under 36
  characters); note is a short takeaway.
- sort: bars sorting themselves with rising tones; title (e.g. "Bubble sort") and label for the counter.
- network: a packet hops through 2-4 routers (hops) from one device (icon, label) to another.
- hardware: 2-4 parts (icon, label, value like "3 GB/s") with data flowing between them; the slowest
  lights up red on "cue"; note is the takeaway.
- mockui: a generic phone settings screen; a pointer taps 1-4 steps (short labels) and their switches
  turn on; result is a short confirmation ("PROTECTED"). Never a real app's name or look.
- search: a search bar types the query; 2-4 results appear (under 38 characters); flag is the index of
  the result marked with label ("AD", "FAKE"), or -1.
- meter: a gauge swings to value (0 to 1) across 2-3 zones ("weak", "okay", "strong"); display is the
  word or number shown.
- quiz: a question (under 70 characters), two options, answer 0 or 1, a countdown, then the reveal;
  verdict is the stamp ("MYTH", "FACT"). A pattern interrupt mid-video.
- typo: 2-9 words of kinetic typography, each word arriving its own way as it is spoken; accent is the
  key word.
- Icon names: phone, laptop, screen, wifi, lock, unlock, key, chip, cloud, battery, globe, satellite,
  brain, robot, camera, image, mic, shield, warning, search, chat, code, database, server, user, users,
  eye, bolt, clock, check, cross, star, gear, signal, bluetooth, pin, file, zip, mail, bug, speaker,
  link, fingerprint, sparkle, download, upload, bulb, memory, disk, play, headphones, sun, moon, heart,
  hash, trash, router, lightning, ai, target, layers.

Footage: "broll" is optional real stock video behind a beat. For beat 1 and at most one other beat, give
2-4 plain words for a shot that fits (people, hands, devices, places, e.g. "person scrolling phone at
night"); never a brand, a logo, a famous person or on-screen text. Use "" for the other beats.

Post: title under 70 characters; description of 2-3 sentences that adds value (no clickbait);
4-6 lowercase hashtags including #shorts. The series is a 1-3 word channel segment name."""


def _repair(card: dict) -> dict:
    """Fix small slips the model often makes instead of sending the whole script back (Phase 5 scripts are
    longer, so every avoidable retry counts): numbers out of range are clamped, an equation of fewer than
    three parts becomes kinetic text, one of more than seven is cut."""
    t = card.get("type")

    def clamp_int(k: str, lo: int, hi: int, dflt: int) -> None:
        try:
            card[k] = max(lo, min(hi, int(card.get(k, dflt))))
        except (TypeError, ValueError):
            card[k] = dflt
    if t == "network":
        clamp_int("hops", 2, 4, 2)
    elif t == "pile":
        clamp_int("count", 6, 40, 12)
    elif t == "grid":
        clamp_int("cols", 1, 10, 10); clamp_int("rows", 1, 4, 4)
    elif t == "equation":
        parts = [p for p in card.get("parts") or [] if isinstance(p, dict) and str(p.get("text", "")).strip()]
        if len(parts) > 7:
            card["parts"] = parts[:7]
        elif len(parts) < 3:
            words = " ".join(str(p.get("text", "")) for p in parts).split()
            acc = next((str(p.get("text", "")).split()[0] for p in parts if p.get("accent")), "")
            if 2 <= len(words) <= 8:
                return {"type": "kinetic", "text": " ".join(words), "accent": acc}
    return card


def _clean(card: dict) -> dict:
    """Drop the schema's "unused" placeholders so cards get their defaults."""
    out: dict = {}
    nl = lambda x: x.replace("\\n", "\n") if isinstance(x, str) else x  # noqa: E731 - a double-escaped line break
    for k, v in card.items():
        if v in ("", [], None) or (k == "winner" and not v):
            continue
        if isinstance(v, dict):
            v = _clean(v)
        elif isinstance(v, list):
            v = [_clean(x) if isinstance(x, dict) else nl(x) for x in v]
        out[k] = nl(v)
    return out


V3_CARDS = {"device3d", "globe3d", "bars3d", "text3d", "collapse", "pile", "dominoes", "swarm", "warp", "whiteboard",
            "scribble", "map", "route", "race", "line", "donut", "scale", "terminal", "diff", "sort", "network",
            "hardware", "mockui", "search", "meter", "quiz", "typo"}


def v3_card_problems(card: dict) -> list[str]:
    """Content rules for the Motion Engine v3 scenes (lengths that fit, numbers that make sense)."""
    t, g, bad = card.get("type"), card.get, []

    def need(cond: bool, msg: str) -> None:
        if not cond:
            bad.append(msg)

    def length(v, n: int, what: str) -> None:
        need(len(str(v or "")) <= n, f"{what} '{str(v)[:40]}' longer than {n} characters")

    def items(key: str, lo: int, hi: int) -> list:
        v = g(key) or []
        need(lo <= len(v) <= hi, f"{key} needs {lo}-{hi} entries")
        return v

    def num(v) -> bool:
        return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v

    if t == "device3d":
        need(g("device") in ("phone", "laptop", "chip", "server", "satellite"), "device must be phone, laptop, chip, server or satellite")
        length(g("screen"), 8, "screen"); length(g("label"), 26, "label")
    elif t == "globe3d":
        for p in items("places", 1, 3):
            need(bool(str(p.get("name", "")).strip()), "every place needs a name")
    elif t == "bars3d":
        for it in items("items", 2, 5):
            need(num(it.get("value")), "values must be numbers"); length(it.get("label"), 12, "label")
    elif t in ("text3d", "swarm", "warp"):
        need(1 <= len(str(g("text", "")).strip()) <= 10, "text needs 1-10 characters")
    elif t == "collapse":
        for x in items("blocks", 3, 6):
            length(x, 12, "block")
    elif t == "pile":
        need(isinstance(g("count"), int) and 6 <= g("count") <= 40, "count must be 6-40"); length(g("display"), 12, "display")
    elif t == "dominoes":
        for x in items("items", 3, 6):
            length(x, 12, "domino")
    elif t == "whiteboard":
        for it in items("items", 1, 3):
            length(it.get("label"), 18, "label")
        length(g("title"), 24, "title")
    elif t == "scribble":
        length(g("text"), 40, "text"); length(g("note"), 24, "note")
        need(bool(g("mark")) and str(g("mark")).split()[0].lower().strip(".,!?") in [w.lower().strip(".,!?") for w in str(g("text", "")).split()],
             "mark must be a word of the text")
    elif t == "map":
        need(bool(g("countries")) or bool(g("places")), "needs countries or places")
        need(len(g("countries") or []) <= 6 and len(g("places") or []) <= 4, "at most 6 countries and 4 places")
    elif t == "route":
        need(bool(str(g("from", "")).strip()) and bool(str(g("to", "")).strip()), "needs from and to"); length(g("label"), 16, "label")
    elif t == "race":
        per = items("periods", 2, 4)
        for it in items("items", 3, 5):
            vals = it.get("values") or []
            need(len(vals) == len(per) and all(num(v) for v in vals), "each item needs one number per period")
            length(it.get("label"), 12, "label")
    elif t == "line":
        pts = items("points", 3, 8)
        need(all(num(p.get("y")) for p in pts), "y values must be numbers"); length(g("display"), 10, "display")
    elif t == "donut":
        for it in items("items", 2, 4):
            need(num(it.get("value")) and it.get("value") > 0, "values must be positive numbers"); length(it.get("label"), 14, "label")
    elif t == "scale":
        for it in items("items", 2, 4):
            need(num(it.get("value")) and it.get("value") > 0, "values must be positive numbers"); length(it.get("display"), 10, "display")
    elif t == "terminal":
        lines = items("lines", 2, 6)
        need(any(str(x).startswith("$ ") for x in lines), "at least one line must be a command starting with '$ '")
        for x in lines:
            length(x, 40, "line")
    elif t == "diff":
        for x in items("removed", 1, 3) + items("added", 1, 3):
            length(x, 36, "line")
    elif t == "network":
        need(isinstance(g("hops"), int) and 2 <= g("hops") <= 4, "hops must be 2-4")
        for k in ("from", "to"):
            length((g(k) or {}).get("label"), 14, f"{k} label")
    elif t == "hardware":
        for it in items("parts", 2, 4):
            length(it.get("label"), 12, "label"); length(it.get("value"), 12, "value")
    elif t == "mockui":
        for it in items("steps", 1, 4):
            length(it.get("label"), 22, "step")
        length(g("app"), 14, "app"); length(g("result"), 16, "result")
    elif t == "search":
        res = items("results", 2, 4)
        length(g("query"), 40, "query")
        for x in res:
            length(x, 38, "result")
        need(isinstance(g("flag", -1), int) and -1 <= g("flag", -1) < max(1, len(res)), "flag must be -1 or a result index")
    elif t == "meter":
        need(num(g("value")) and 0 <= g("value") <= 1, "value must be 0-1"); items("zones", 2, 3); length(g("display"), 10, "display")
    elif t == "quiz":
        for x in items("options", 2, 2):
            length(x, 18, "option")
        length(g("question"), 70, "question"); need(g("answer", 0) in (0, 1), "answer must be 0 or 1")
    elif t == "typo":
        need(2 <= len(str(g("text", "")).split()) <= 9, "text needs 2-9 words"); length(g("text"), 60, "text")
    return bad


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
    elif t == "chat":
        need(bool(card.get("user")) and bool(card.get("ai")), "needs user and ai text")
        short(str(card.get("user", "")), 80, "user")
        short(str(card.get("ai", "")), 140, "ai")
        short(str(card.get("verdict", "")), 18, "verdict")
    elif t == "lock":
        need(bool(card.get("plain")), "needs plain text")
        short(str(card.get("plain", "")), 18, "plain")
        short(str(card.get("cipher", "")), 20, "cipher")
    elif t in ("flow", "icons"):
        key = "steps" if t == "flow" else "items"
        items = card.get(key, [])
        need(2 <= len(items) <= 4, f"needs 2-4 {key}")
        for it in items:
            short(str(it.get("label", "")), 16, "label")
            if it.get("icon") not in ICON_NAMES:
                log.info(f"writer: beat {i + 1}: unknown icon {it.get('icon')!r} -> sparkle")
                it["icon"] = "sparkle"
    elif t == "code":
        lines = card.get("lines", [])
        need(2 <= len(lines) <= 5, "needs 2-5 lines")
        for ln in lines:
            short(str(ln), 40, "code line")
    elif t == "phone":
        need(1 <= len(card.get("lines", [])) <= 3, "needs 1-3 lines")
        for ln in card.get("lines", []):
            short(str(ln), 44, "message")
        if card.get("icon") and card["icon"] not in ICON_NAMES:
            card["icon"] = "chat"
    elif t == "chip":
        short(str(card.get("core", "")), 6, "core")
    elif t == "kinetic":
        need(2 <= len(str(card.get("text", "")).split()) <= 10, "text needs 2-10 words")
    elif t == "reveal":
        need(1 <= len(str(card.get("word", "")).strip()) <= 10, "word needs 1-10 characters")
    elif t in V3_CARDS:
        bad += [f"beat {i + 1} ({t}): {m}" for m in v3_card_problems(card)]
    # cue words must be spoken in this beat; a wrong cue is dropped rather than failing the script
    for holder in [card, *card.get("items", []), *card.get("parts", []), *card.get("steps", []), *card.get("places", [])]:
        for key in ("cue", "to_cue"):
            if isinstance(holder, dict) and holder.get(key) and norm(holder[key].split()[0]) not in words:
                log.info(f"writer: beat {i + 1}: dropping cue {holder[key]!r} (not spoken in the beat)")
                holder.pop(key)
    return bad


def build_spec(row: dict, data: dict, preset: str, by: str = CLAUDE_MODEL) -> tuple[dict, list[str]]:
    beats = [{"say": b["say"].strip(), "card": _repair(_clean(b["card"])),
              **({"broll": str(b["broll"]).strip()[:60]} if str(b.get("broll") or "").strip() else {})}
             for b in data["beats"]]
    voice = BRAND_VOICE                    # the writer's own pick is ignored: one narrator for the page
    post = data["post"]
    series = str(row.get("series") or data.get("series") or "Explained")
    spec = {
        "slug": row["slug"], "title": data["title"], "series": series,
        "voice": {"engine": "kokoro", "name": voice, "speed": VOICE_SPEED,
                  "lang": "en-gb" if voice.startswith("b") else "en-us"},
        "length": "40-45",                 # Phase 5: the pipeline fits the voice into 40-45 s
        "beats": beats, "style": style_for(preset, series),
        "post": {"title": post["title"], "description": post["description"],
                 "hashtags": post.get("hashtags") or ["#shorts"], "sources": post.get("fact_notes") or []},
        "generated": {"by": by, "at": time.strftime("%Y-%m-%d %H:%M:%S"), "preset": series_preset(series) or preset,
                      "review": "required"},
    }
    brain_on = bool(row.get("series"))       # rows from the content brain carry a series
    if brain_on:
        hook = row.get("_hook") or {}
        spec["generated"]["brain"] = {
            "series": series, "topic_score": row.get("score", ""), "source": row.get("source", ""),
            "hook": hook.get("hook") or "", "hook_score": hook.get("score"), "hooks": hook.get("hooks", []),
            "loop": data.get("loop") or {}, "example": str(data.get("example") or "")}
    problems = validate(spec)
    types = [b["card"].get("type") for b in beats]
    if types and max(types.count(x) for x in set(types)) > 2:
        problems.append("a card type is used more than twice")
    for i, b in enumerate(beats):
        try:
            problems += card_problems(i, b["card"], b["say"])
        except (ValueError, TypeError) as e:
            problems.append(f"beat {i + 1}: {e}")
    per_beat = [] if problems else [sum(len(t.spoken) for t in parse_say(b["say"], i)) for i, b in enumerate(beats)]
    if brain_on:                             # retention pass: pacing, open loop, interrupts, callback, plain words
        from . import brain
        soft = brain.retention_problems(beats, data, (row.get("_hook") or {}).get("hook"))
        spec["generated"]["brain"]["retention_misses"] = soft
        problems += soft
        problems += brain.number_problems(beats, post.get("fact_notes") or [])     # a fact rule: always hard
    for i, n in enumerate(per_beat):
        if n > 22:
            problems.append(f"beat {i + 1} has {n} spoken words; split it so no beat is longer than 15")
    words = sum(per_beat)
    if words and not 96 <= words <= 130:
        problems.append(f"{words} spoken words; aim for 105-120 (about 42 seconds)")
    if not 8 <= len(beats) <= 13:
        problems.append(f"{len(beats)} beats; write 9 to 11")
    return spec, problems


# --------------------------------------------------------------------------- providers
def _gemini_key() -> str:
    return (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()


def _claude_ready() -> tuple[bool, str]:
    if importlib.util.find_spec("anthropic") is None:
        return False, "the anthropic package is not installed"
    profile_dir = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "anthropic"
    if not (os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")
            or os.environ.get("ANTHROPIC_PROFILE") or profile_dir.is_dir()):
        return False, "no Anthropic credentials (ANTHROPIC_API_KEY or `ant auth login`)"
    return True, f"Claude ({CLAUDE_MODEL})"


def provider() -> tuple[str | None, str]:
    """The script writer to use: ("gemini" | "claude" | None, a reason for the log)."""
    want = os.environ.get("SCRIPT_WRITER", "auto").strip().lower()
    if want in ("none", "off", "false", "0"):
        return None, "SCRIPT_WRITER=none"
    if want in ("auto", "gemini", "google"):
        if _gemini_key():
            return "gemini", "Gemini API (free tier)"
        if want != "auto":
            return None, "GEMINI_API_KEY is not set (free key: Google AI Studio > Get API key)"
    ok, why = _claude_ready()
    if ok and want in ("auto", "claude", "anthropic"):
        return "claude", why
    if want in ("claude", "anthropic"):
        return None, why
    return None, "no script writer: set GEMINI_API_KEY (free, from Google AI Studio) or Anthropic credentials"


def available() -> tuple[bool, str]:
    name, why = provider()
    return name is not None, why


_MARK = re.compile(r"\s*\[[^\]]*\]\s*$")
_STATUS_NOTE = re.compile(r"^(no spec|script writer|drive:|in progress)", re.I)


def editor_notes(row: dict) -> str:
    """The row's notes for the writer (e.g. a topic's angle), minus status text the pipeline wrote."""
    notes = _MARK.sub("", str(row.get("notes", ""))).strip()
    return "" if not notes or _STATUS_NOTE.match(notes) else notes


def _recent_titles(limit: int = 150) -> list[str]:
    titles: list[str] = []
    for p in sorted(SPECS.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:limit]:
        try:
            titles.append(str(json.loads(p.read_text(encoding="utf-8")).get("title", "")))
        except (OSError, ValueError):
            continue
    return sorted(t for t in titles if t)


def _prompt(row: dict) -> str:
    notes, series, hook = editor_notes(row), str(row.get("series") or ""), row.get("_hook") or {}
    lines = [f"Topic: {row['topic']}", f"Slug: {row['slug']}"]
    if series:
        from . import brain
        lines.append(f"Series: {series} - {brain.series_brief(series)} Write \"{series}\" in the series field.")
    if notes:
        lines.append(f"Notes from the editor: {notes}")
    if hook.get("hook"):
        lines.append(f"Chosen hook (beat 1 says this, lightly edited at most): \"{hook['hook']}\". It makes the viewer "
                     f"ask: \"{hook.get('question', '')}\". Answer that in a middle beat and call back to the hook at the end.")
    lines.append(f"Existing videos (do not repeat their angle): {'; '.join(_recent_titles()) or 'none'}")
    try:
        from .variety import writer_hint
        hint = writer_hint()
    except Exception:  # noqa: BLE001 - a hint is optional
        hint = ""
    if hint:
        lines.append(f"Variety: {hint}")
    lines.append("Write the video.")
    return "\n".join(lines) + "\n"


def _json_from(text: str) -> dict:
    """Parse the JSON object in a model reply (tolerates code fences or text around it)."""
    t = text.strip()
    if t.startswith("```"):
        t = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", t).strip()
    try:
        data = json.loads(t)
    except json.JSONDecodeError:
        i, j = t.find("{"), t.rfind("}")
        if i < 0 or j <= i:
            raise
        data = json.loads(t[i:j + 1])
    if not isinstance(data, dict):
        raise ValueError("the reply is not a JSON object")
    return data


# --------------------------------------------------------------------------- Claude (paid)


_CLAUDE_SCHEMA = [SCHEMA]


def _ask(client, messages: list[dict], system: str | None = None):
    import anthropic
    try:
        return client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",                      # re-run on a fallback model if a request is declined
            output_config={"effort": "high", "format": {"type": "json_schema", "schema": _CLAUDE_SCHEMA[0]}},
            system=system or SYSTEM,
            messages=messages,
        )
    except anthropic.BadRequestError as e:
        if "schema" in str(e.message).lower() and _CLAUDE_SCHEMA[0] is SCHEMA:
            log.warning("writer: Claude rejected the full card schema; retrying with the classic cards only")
            _CLAUDE_SCHEMA[0] = SCHEMA_V2
            return _ask(client, messages, system)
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


def _write_spec_claude(row: dict, attempts: int = 4) -> Path | None:
    import anthropic
    client = anthropic.Anthropic()
    preset = pick_preset(str(row.get("id", "0")))
    messages: list[dict] = [{"role": "user", "content": _prompt(row)}]
    for attempt in range(1, attempts + 1):
        resp = _ask(client, messages, SYSTEM if row.get("series") else LEGACY_SYSTEM)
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
        problems = _keep_last(row, spec, problems, attempt, attempts)
        if not problems and spec is not None:
            problems = _checked(spec)
            problems += _release_hook(row, problems)
        if not problems and spec is not None:
            path = SPECS / f"{row['slug']}.json"
            write_json(path, spec)
            log.info(f"writer: wrote {path.name} (preset {preset}, fact check {spec['generated']['fact_check']}); "
                     "human review required before posting")
            return path
        log.warning(f"writer: {row['slug']} attempt {attempt} invalid: {'; '.join(problems)[:400]}")
        # pass the whole reply back (thinking blocks included, unchanged), then the fixes needed
        messages = messages + [{"role": "assistant", "content": resp.content},
                               {"role": "user", "content": "Fix these problems and return the whole JSON again:\n- "
                                + "\n- ".join(problems)}]
    return None


# --------------------------------------------------------------------------- Gemini (free tier)
# Time limits: a slow or overloaded provider must never stall the daily run (the job stops at 120 min).
def _env_s(name: str, default: float) -> float:
    try:
        return max(30.0, float(os.environ.get(name, "").strip() or default))
    except ValueError:
        return default


WRITER_BUDGET_S = _env_s("WRITER_BUDGET_S", 900)   # one topic: every script attempt plus the fact check
WALK_BUDGET_S = _env_s("GEMINI_WALK_S", 600)       # one request, across every model it tries
CALL_TIMEOUT_S = 150.0                             # one HTTP call; a reply normally takes 10-60 s
_deadline: float | None = None
_demoted: list[str] = []                           # models that failed or hung this run: tried last


@contextlib.contextmanager
def _budget(seconds: float):
    """Inside this block, Gemini calls give up when the time is up (nested budgets keep the earlier end)."""
    global _deadline
    old = _deadline
    end = time.time() + seconds
    _deadline = end if old is None else min(old, end)
    try:
        yield
    finally:
        _deadline = old


def _time_left() -> float:
    return float("inf") if _deadline is None else _deadline - time.time()


def _gemini_call(path: str, body: dict | None = None, timeout: float = CALL_TIMEOUT_S) -> dict:
    req = urllib.request.Request(
        f"{GEMINI_API}/{path}", data=None if body is None else json.dumps(body).encode("utf-8"),
        method="GET" if body is None else "POST",
        headers={"x-goog-api-key": _gemini_key(), "Content-Type": "application/json"})  # key never in the URL
    with urllib.request.urlopen(req, timeout=timeout) as resp:                          # honours HTTPS_PROXY
        return json.loads(resp.read().decode("utf-8"))


def _gemini_error(e: urllib.error.HTTPError) -> tuple[int, str, str, float, bool]:
    """(code, status, message, retry-after seconds, daily quota hit) from a Gemini API error."""
    try:
        err = json.loads(e.read().decode("utf-8", "replace")).get("error", {})
    except (ValueError, OSError, AttributeError):
        err = {}
    retry, per_day = 0.0, False
    for d in err.get("details", []) or []:
        if str(d.get("@type", "")).endswith("RetryInfo"):
            m = re.match(r"([\d.]+)s", str(d.get("retryDelay", "")))
            retry = float(m.group(1)) if m else 0.0
        for v in d.get("violations", []) or []:
            if "PerDay" in str(v.get("quotaId", "")) or "per_day" in str(v.get("quotaMetric", "")).lower():
                per_day = True
    msg = str(err.get("message") or e.reason)
    if "limit: 0" in msg:
        per_day = True                                   # this model has no free quota at all
    return e.code, str(err.get("status", "")), msg, retry, per_day


def _version(name: str) -> float:
    m = re.search(r"gemini-(\d+(?:\.\d+)?)", name)
    return float(m.group(1)) if m else 0.0


def gemini_models() -> list[str]:
    """Text models to try, best first: $GEMINI_MODEL (comma list) or the live list of Flash models."""
    global _models_cache
    if _models_cache is not None:
        return _models_cache
    forced = [m.strip() for m in os.environ.get("GEMINI_MODEL", "").split(",") if m.strip()]
    if forced:
        _models_cache = forced
        return forced
    found: list[str] = []
    try:
        token = ""
        for _ in range(5):
            data = _gemini_call("models?pageSize=1000" + (f"&pageToken={token}" if token else ""), timeout=60)
            for m in data.get("models", []):
                name = str(m.get("name", "")).removeprefix("models/")
                if ("generateContent" in m.get("supportedGenerationMethods", []) and name.startswith("gemini-")
                        and "flash" in name and not _NOT_TEXT.search(name)):
                    found.append(name)
            token = data.get("nextPageToken", "")
            if not token:
                break
    except Exception as e:  # noqa: BLE001 - the built-in list still works
        log.warning(f"writer: could not list Gemini models ({type(e).__name__}); using the built-in list")
    ranked = sorted(set(found), key=lambda n: ("lite" in n, "preview" in n, -_version(n), n))
    _models_cache = (ranked + [m for m in GEMINI_MODELS if m not in ranked])[:10]
    log.info(f"writer: Gemini models to try: {', '.join(_models_cache)}")
    return _models_cache


def _gemini_order() -> list[str]:
    models = [m for m in gemini_models() if m not in _dead_models]
    return [m for m in models if m not in _demoted] + [m for m in _demoted if m in models]


def _demote(model: str) -> None:
    if model in _demoted:
        _demoted.remove(model)
    _demoted.append(model)


def _gemini_generate(system: str, contents: list[dict], temperature: float = 0.9) -> tuple[str, dict, str, str]:
    """One JSON reply: (text, the model turn to send back on a retry, model name, finish reason).

    Walks the model list: waits out a short per-minute limit, retries an overloaded model once, and
    moves on when a model's free daily quota is used up, it keeps failing or it hangs (that model is
    then tried last for the rest of the run). Gives up after WALK_BUDGET_S or the caller's budget.
    Raises RuntimeError for a bad key or when no model answers in time."""
    body = {"systemInstruction": {"parts": [{"text": system}]}, "contents": contents,
            "generationConfig": {"responseMimeType": "application/json", "temperature": temperature,
                                 "maxOutputTokens": 16384}}
    tried: list[str] = []
    stop = time.time() + WALK_BUDGET_S
    if _deadline is not None:
        stop = min(stop, _deadline)
    for model in _gemini_order():
        for attempt in range(3):
            left = stop - time.time()
            if left < 20:
                log.warning("writer: Gemini took too long; giving up on this request")
                raise RuntimeError("Gemini API: out of time (" + ("; ".join(tried)[-400:] or "no reply") + ")")
            t0 = time.time()
            try:
                data = _gemini_call(f"models/{model}:generateContent", body, timeout=min(CALL_TIMEOUT_S, left))
            except urllib.error.HTTPError as e:
                code, status, msg, retry, per_day = _gemini_error(e)
                if code in (401, 403) or "API key" in msg or "API_KEY" in msg:
                    raise RuntimeError(f"Gemini API key problem ({code} {status}): {msg[:200]}") from None
                per_minute, wait = code == 429 and not per_day, (retry or 30) + 1
                if per_minute and retry <= 90 and attempt < 2 and wait < left - 30:
                    log.info(f"writer: {model} is rate limited; waiting {wait:.0f}s")
                    time.sleep(wait)
                    continue
                if code >= 500 and attempt < 1:
                    log.info(f"writer: {model} returned {code} {status}; retrying once in 8s")
                    time.sleep(8)
                    continue
                if code >= 500 or per_minute:
                    _demote(model)                       # busy right now: try it again later in the run
                else:
                    _dead_models.add(model)              # daily quota gone, no free tier, or not found
                log.info(f"writer: {model} unavailable ({code} {status}); trying the next model")
                tried.append(f"{model}: {code} {status or msg[:60]}")
                break                                    # next model
            except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException, ValueError) as e:
                hung = isinstance(e, TimeoutError) or "timed out" in str(e).lower()
                if not hung and attempt < 1:
                    log.info(f"writer: {model} network error ({type(e).__name__}); retrying once in 5s")
                    time.sleep(5)
                    continue
                _demote(model)
                what = f"no reply after {time.time() - t0:.0f}s" if hung else f"network error ({type(e).__name__})"
                log.info(f"writer: {model} {what}; trying the next model")
                tried.append(f"{model}: {'timeout' if hung else type(e).__name__}")
                break
            cand = (data.get("candidates") or [{}])[0]
            content = cand.get("content") or {}
            finish = (data.get("promptFeedback") or {}).get("blockReason") or cand.get("finishReason", "")
            text = "".join(p.get("text", "") for p in content.get("parts", []) or [] if not p.get("thought"))
            use = data.get("usageMetadata", {})
            log.info(f"writer: gemini {model} finish={finish} tokens in/out="
                     f"{use.get('promptTokenCount')}/{use.get('candidatesTokenCount')} in {time.time() - t0:.0f}s")
            return text, content, model, str(finish)
    raise RuntimeError("Gemini API: no model answered (" + "; ".join(tried)[-500:] + ")")


def _write_spec_gemini(row: dict, attempts: int = 4) -> Path | None:
    with _budget(WRITER_BUDGET_S):
        if row.get("series") and "_hook" not in row:
            row["_hook"] = hook_lab(row, row["series"])
        return _write_spec_gemini_inner(row, attempts)


def _write_spec_gemini_inner(row: dict, attempts: int = 4) -> Path | None:
    preset = pick_preset(str(row.get("id", "0")))
    system = ((SYSTEM if row.get("series") else LEGACY_SYSTEM) + "\n\nReturn ONLY one JSON object, no markdown, that matches this JSON Schema exactly "
              "(every listed field is required; use \"\", [] or false for fields you do not use):\n"
              + json.dumps(SCHEMA, ensure_ascii=False, separators=(",", ":")))
    contents: list[dict] = [{"role": "user", "parts": [{"text": _prompt(row)}]}]
    for attempt in range(1, attempts + 1):
        text, content, model, finish = _gemini_generate(system, contents)
        if finish in _DECLINED:
            log.warning(f"writer: {row['slug']}: Gemini declined ({finish}); leaving the row for a human")
            return None
        if finish == "MAX_TOKENS":
            log.warning(f"writer: {row['slug']}: output hit the token limit; retrying")
            continue
        try:
            data = _json_from(text)
            spec, problems = build_spec(row, data, preset, by=f"gemini/{model}")
        except (json.JSONDecodeError, KeyError, TypeError, ValueError, AttributeError) as e:
            problems, spec = [f"unusable output ({type(e).__name__}: {e})"], None
        if finish == "RECITATION":
            problems.append("the reply was too close to existing text: write everything in your own words")
        problems = _keep_last(row, spec, problems, attempt, attempts)
        if not problems and spec is not None:
            problems = _checked(spec)
            problems += _release_hook(row, problems)
        if not problems and spec is not None:
            path = SPECS / f"{row['slug']}.json"
            write_json(path, spec)
            log.info(f"writer: wrote {path.name} with {model} (preset {preset}, fact check "
                     f"{spec['generated']['fact_check']}); human review required before posting")
            return path
        log.warning(f"writer: {row['slug']} attempt {attempt} invalid: {'; '.join(problems)[:400]}")
        if any(p.startswith("fact check:") for p in problems):
            problems.append("for every claim the fact check flagged: cut it, or say something simpler that is clearly "
                            "true for everyday users; do not swap in another precise technical figure")
        parts = [p for p in content.get("parts", []) or [] if not p.get("thought")] or [{"text": text or "{}"}]
        contents = contents + [{"role": "model", "parts": parts},
                               {"role": "user", "parts": [{"text": "Fix these problems and return the whole "
                                                           "JSON again:\n- " + "\n- ".join(problems)}]}]
    return None


# --------------------------------------------------------------------------- hook lab
HOOK_SYSTEM = """You write hooks for original 40-45 second faceless explainer reels (animated scenes, AI \
voiceover) about AI and everyday tech, for a general English-speaking audience scrolling Facebook Reels.
The hook is the first line: it decides whether people keep watching.
Return one JSON object: {"hooks": [{"text": "...", "visual": "...", "question": "..."}]} with exactly 5
hooks, each from a different angle: (1) a surprising, checkable number; (2) a belief many people hold
that is wrong; (3) an everyday moment the viewer knows; (4) a bold claim that is fully true; (5) what
really happens when the viewer does something ordinary.
Each text: at most 11 words (aim for 6-10), concrete and specific, spoken style; no greeting, no "In this
video", no topic name used as a label, no broad "Why..." question, no engagement bait, nothing that is
false or exaggerated for everyday users. visual: what the very first frame shows (a few words).
question: the one question the hook makes the viewer want answered."""

JUDGE_SYSTEM = """You judge hooks for short explainer reels about AI and everyday tech. For each numbered \
hook give integers 0-10:
- specific: concrete and precise, not vague;
- surprising: would make a typical person stop scrolling;
- visual: easy to show on screen in the very first frame;
- true: 10 when it is completely true for what everyday users experience; 0 when it is false,
  misleading or exaggerated (absolute words like never, always, only, all must really hold).
Return one JSON object: {"scores": [{"i": 1, "specific": 0, "surprising": 0, "visual": 0, "true": 0,
"note": "one short reason"}]}"""

_NUMBER_WORD = re.compile(r"\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|"
                          r"hundred|thousand|million|billion|trillion|half|double|twice)\b", re.I)
_BAD_OPEN = re.compile(r"(?i)^(hi|hey|hello|welcome|in this video|today we|let's talk|did you know)\b")


def _hook_rules(text: str) -> list[str]:
    bad = []
    if len(text.split()) > 11:
        bad.append("over 11 words")
    if _BAD_OPEN.match(text):
        bad.append("weak opening")
    if re.match(r"(?i)^why\b", text) and text.rstrip().endswith("?"):
        bad.append("broad why-question")
    if re.search(r"(?i)watch (till|to) the end|comment|follow for|like and", text):
        bad.append("engagement bait")
    return bad


def hook_lab(row: dict, series: str = "") -> dict | None:
    """Five hooks for the topic, judged by a second, low-temperature call; the best true one wins.
    Returns {"hook", "question", "visual", "score", "hooks": [...]} (hook None when none passes), or None
    when the lab could not run (the script writer then writes its own hook)."""
    if os.environ.get("HOOK_LAB", "on").strip().lower() in ("0", "off", "no", "false"):
        return None
    try:
        data = _ask_json(HOOK_SYSTEM, f"Topic: {row['topic']}\nSeries: {series or 'explainer'}\n"
                         f"Angle: {editor_notes(row) or '(none)'}", temperature=1.0)
    except Exception as e:  # noqa: BLE001 - the script writer can still write its own hook
        log.warning(f"writer: hook lab could not run ({e})")
        return None
    hooks = [h for h in data.get("hooks", []) or [] if isinstance(h, dict) and str(h.get("text", "")).strip()][:5]
    if not hooks:
        return None
    listing = "\n".join(f"{i + 1}. {' '.join(str(h['text']).split())}" for i, h in enumerate(hooks))
    try:
        judged = _ask_json(JUDGE_SYSTEM, f"Topic: {row['topic']}\nHooks:\n{listing}", temperature=0.2)
        by_i = {int(x["i"]): x for x in judged.get("scores", []) or [] if isinstance(x, dict) and str(x.get("i", "")).isdigit()}
    except Exception as e:  # noqa: BLE001 - unjudged hooks are ranked by the local rules only
        log.warning(f"writer: hook judge could not run ({e}); ranking hooks by the local rules")
        by_i = {}
    out = []
    for i, h in enumerate(hooks):
        text = " ".join(str(h["text"]).split()).strip('"')
        sc = by_i.get(i + 1, {})
        g = lambda k: max(0, min(10, int(float(sc.get(k, 5) or 0))))  # noqa: E731
        rules = _hook_rules(text)
        true_ok = g("true") >= 8 if sc else True
        total = g("specific") + g("surprising") + g("visual") + (1 if re.search(r"\d", text) or _NUMBER_WORD.search(text) else 0)
        from . import brain
        bonus = brain.hook_bonus(text)       # learning loop: hook styles that did well on the page
        total += bonus
        out.append({"text": text, "visual": str(h.get("visual", ""))[:80], "question": str(h.get("question", ""))[:160],
                    "scores": {k: g(k) for k in ("specific", "surprising", "visual", "true")} if sc else {},
                    "total": total, "bonus": bonus, "ok": not rules and true_ok,
                    "why": "; ".join(rules + ([] if true_ok else ["judged not fully true"]) + ([str(sc.get("note", ""))[:100]] if sc.get("note") else []))})
    best = max((h for h in out if h["ok"]), key=lambda h: h["total"], default=None)
    log.info(f"writer: {row.get('slug')}: hooks " + " | ".join(f"{h['total']}{'' if h['ok'] else 'x'} {h['text']}" for h in out))
    if best is None:
        return {"hook": None, "question": "", "visual": "", "score": None, "hooks": out}
    return {"hook": best["text"], "question": best["question"], "visual": best["visual"], "score": best["total"], "hooks": out}


# --------------------------------------------------------------------------- entry points
def write_spec(row: dict, attempts: int = 4) -> Path | None:
    """Generate, validate and save specs/<slug>.json for a row; None if it never validates.
    Rows with a series (from the content brain) get the hook lab first and the retention pass.

    Raises RuntimeError when the provider itself fails (bad key, quota used up, network)."""
    from . import brain
    if row.get("series") and not brain.enabled():   # BRAIN=off: the old writer, exactly as before Phase 2
        row = {k: v for k, v in row.items() if k not in ("series", "_hook")}
    name, why = provider()
    if name == "gemini":
        return _write_spec_gemini(row, attempts)
    if name == "claude":
        if row.get("series") and "_hook" not in row:
            row["_hook"] = hook_lab(row, row["series"])
        return _write_spec_claude(row, attempts)
    raise RuntimeError(f"no script writer ({why})")


def _ask_json(system: str, prompt: str, temperature: float = 0.9) -> dict:
    """One JSON object from the configured provider (no conversation, no schema)."""
    name, why = provider()
    if name == "gemini":
        text, _, _, finish = _gemini_generate(system, [{"role": "user", "parts": [{"text": prompt}]}], temperature)
        if finish in _DECLINED:
            raise RuntimeError(f"Gemini declined ({finish})")
    elif name == "claude":
        import anthropic
        resp = anthropic.Anthropic().messages.create(
            model=CLAUDE_MODEL, max_tokens=4000, system=system,
            messages=[{"role": "user", "content": prompt + "\nReturn only the JSON object."}])
        text = "".join(b.text for b in resp.content if b.type == "text")
    else:
        raise RuntimeError(f"no script writer ({why})")
    return _json_from(text)


CHECK_SYSTEM = """You are a strict fact-checker for short educational videos. You get one video's \
voiceover script, the text shown on screen for each beat, the post description and the writer's fact notes.

Check every factual claim and every number, including the arithmetic and the comparisons the words or
the on-screen text imply ("matches", "more than", "half", "doubles"): recompute them. Report only real
errors that a careful expert would correct: statements that are false or misleading, and numbers or
comparisons that do not add up. Be especially strict with absolute words (zero, never, always, only,
exactly, all, nobody): they must hold for what everyday users experience, not just in a narrow technical
sense ("GPS uses zero data" is misleading when map apps use data). Flag popular origin stories and "facts"
that are myths. Do not flag style, wording, harmless simplification or widely taught explanations.
For each problem say what is wrong and give the correct version.
If an open question is given, check that the named beat really answers it; if not, report "open loop not
paid off: ..." and say what the answer should be.
Return one JSON object: {"ok": true or false, "problems": ["...", ...]} (problems empty when ok)."""


def _screen_text(card: object) -> object:
    """A card's visible text (cue words, which only time the animation, are left out)."""
    if isinstance(card, dict):
        return {k: _screen_text(v) for k, v in card.items() if not k.endswith("cue") and k != "type"}
    if isinstance(card, list):
        return [_screen_text(x) for x in card]
    return card


def fact_check(spec: dict, second: bool = False) -> list[str] | None:
    """Problems found by an independent fact-check pass; [] when it passes, None when the check
    could not run (FACT_CHECK=0, or the provider failed) - a failed check never blocks a script.
    second=True is the content brain's second pass, aimed at what a first pass most often misses."""
    if os.environ.get("FACT_CHECK", "1").strip().lower() in ("0", "false", "no", "off"):
        return None
    lines = []
    for i, b in enumerate(spec["beats"], 1):
        lines += [f"Beat {i} voiceover: {b['say']}",
                  f"Beat {i} on screen ({b['card'].get('type')}): {json.dumps(_screen_text(b['card']), ensure_ascii=False)}"]
    lines += [f"Post description: {spec['post'].get('description', '')}",
              "Fact notes: " + " | ".join(spec["post"].get("sources", []))]
    loop = ((spec.get("generated") or {}).get("brain") or {}).get("loop") or {}
    if loop.get("question") and isinstance(loop.get("payoff_beat"), int):
        lines.append(f"Open question from the hook: \"{loop['question']}\" - answered in beat {loop['payoff_beat']}.")
    if second:
        lines.append("Second pass: an earlier check passed this script. Look again only at what is most often "
                     "missed: recompute every number and comparison, test every absolute word (never, always, "
                     "only, all, zero) against what everyday users experience, and check that each fact note "
                     "really supports the line it belongs to. Ignore style.")
    try:
        data = _ask_json(CHECK_SYSTEM, "\n".join(lines), temperature=0.2)
    except Exception as e:  # noqa: BLE001 - the check is a safety net, not a gate on the provider
        log.warning(f"writer: fact check could not run ({e}); the script is kept for human review")
        return None
    return [" ".join(str(p).split()) for p in data.get("problems", []) or [] if str(p).strip()]


def _soft_only(spec: dict | None, problems: list[str]) -> bool:
    """True when every problem left is a retention target, not a hard rule (cards, facts, length): on the
    last attempt such a draft is kept rather than losing the video, and the misses stay on record."""
    misses = (((spec or {}).get("generated") or {}).get("brain") or {}).get("retention_misses")
    return bool(problems) and misses is not None and all(p in misses for p in problems)


def _release_hook(row: dict, problems: list[str]) -> list[str]:
    """The fact check found a problem in the opening line: the chosen hook stops being required (the writer
    may write a new, fully true one) instead of the topic failing over a hook it had to keep."""
    hook = (row.get("_hook") or {}).get("hook")
    if hook and any(re.search(r"\b(beat 1\b|hook|title|opening)", p, re.I) for p in problems):
        row["_hook"] = {**row["_hook"], "hook": "", "released": hook}
        log.warning(f"writer: {row.get('slug')}: the fact check flagged the opening; the chosen hook is no longer required")
        return ["the fact check flagged the opening line: write a new beat 1 hook that is fully true (it no longer "
                "has to match the chosen hook), keep it under 12 words, and keep the callback at the end"]
    return []


def _keep_last(row: dict, spec: dict | None, problems: list[str], attempt: int, attempts: int) -> list[str]:
    if attempt == attempts and spec is not None and _soft_only(spec, problems):
        log.warning(f"writer: {row['slug']}: keeping the last draft; retention targets missed: {'; '.join(problems)[:300]}")
        return []
    return problems


def _checked(spec: dict) -> list[str]:
    """Run the fact check, record its outcome in the spec and return problems for the writer to fix."""
    issues = fact_check(spec)
    passes = 0 if issues is None else 1
    if issues == [] and (spec.get("generated") or {}).get("brain"):     # content brain: a second pass
        again = fact_check(spec, second=True)
        if again is not None:
            issues, passes = again, 2
    spec["generated"]["fact_check"] = "skipped" if issues is None else ("passed" if not issues else "failed")
    spec["generated"]["fact_check_passes"] = passes
    if issues:
        log.warning(f"writer: {spec['slug']}: fact check found {len(issues)} problem(s): {'; '.join(issues)[:300]}")
    return [f"fact check: {p}" for p in issues or []]


TOPIC_SYSTEM = """You choose topics for original 40-45 second faceless explainer reels (animated text \
cards, AI voiceover, word-by-word captions) for an English-speaking audience, mainly in the US, UK, \
Canada and Australia. Return one JSON object: {"topics": [{"topic": "...", "angle": "..."}]}.

A good topic is one clear idea with a surprising hook that can be explained in about 110 spoken words
with well-established, checkable facts, and that stays true for years.
- topic: a plain title, at most 70 characters.
- angle: one sentence for the scriptwriter: the hook and the takeaway.
Never: news or current events, politics, religion, real living private people, medical, legal or
financial advice (explaining a concept such as compound interest is fine; telling people what to buy,
take or do with their money or health is not), or anything that depends on figures you cannot verify.
Every topic must fit the channel niche described by the themes in the request. For technology, explain
how things work: no product reviews, prices, version numbers, rankings or company news (they go stale).
If the popular story about a topic is a myth, frame the topic as myth vs fact and give the true story in
the angle. Vary the formats: myth vs fact, how it works, rule of thumb, comparison, surprising number."""

# The channel niche: AI & tech explained. Override with TOPIC_THEMES (repository variable or .env).
DEFAULT_THEMES = ("how AI works (language models like chatbots, image and voice generators, training, "
                  "hallucinations, deepfakes - the concepts, not product news); everyday tech explained "
                  "(phones, batteries, cameras, screens, Wi-Fi, GPS, Bluetooth, chargers); internet and "
                  "cybersecurity basics (passwords, scams to recognise, encryption, cookies); computing concepts "
                  "(chips, memory, the cloud, algorithms, compression); surprising tech history")


def suggest_topics(existing: list[str], n: int, series: list[str] | None = None) -> list[dict]:
    """New topics not already in the queue, as [{"topic": ..., "angle": ..., "series": ...}] (at most n).
    With `series`, each topic is written for one of those series (named in its "series" field)."""
    themes = os.environ.get("TOPIC_THEMES", "").strip() or DEFAULT_THEMES
    if series:
        from . import brain
        fmt = "; ".join(f"\"{s}\": {brain.series_brief(s)}" for s in series)
        prompt = (f"Suggest {n} new topics, spread evenly over these series: {fmt}. Add a \"series\" field to each "
                  f"topic with the series' exact name. Stay inside these themes: {themes}.\n")
        if brain.NEWS in series:
            prompt += (f"For \"{brain.NEWS}\", pick the idea behind a kind of AI story that keeps coming up in the "
                       "news (for example AI agents, voice cloning scams, chatbot memory), explained so it stays "
                       "true for months; never one specific news event.\n")
    else:
        prompt = f"Suggest {n} new topics. Spread them across these themes: {themes}.\n"
    prompt += ("Do not repeat or closely overlap any of these existing topics:\n- "
               + "\n- ".join(existing[-200:] or ["(none yet)"]))
    data = _ask_json(TOPIC_SYSTEM, prompt, temperature=1.1)
    seen = {t.strip().lower() for t in existing}
    out: list[dict] = []
    for item in data.get("topics", []) or []:
        if not isinstance(item, dict):
            continue
        topic = " ".join(str(item.get("topic", "")).split())[:90].strip()
        if topic and topic.lower() not in seen:
            seen.add(topic.lower())
            out.append({"topic": topic, "angle": " ".join(str(item.get("angle", "")).split())[:300],
                        "series": str(item.get("series", "")).strip()})
    return out[:n]


_SLUG = re.compile(r"[^a-z0-9]+")


def slugify(topic: str) -> str:
    return _SLUG.sub("-", topic.lower()).strip("-")[:40].strip("-") or "video"
