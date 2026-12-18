"""Audio v3 (Phase 3): natural voice pacing, a music beat grid that the scene cuts snap to, ducking and
the voice chain. AUDIO=classic (repository variable) goes back to the Phase 2 audio exactly.

- Pacing: Kokoro's own silence is trimmed from every beat and replaced by pauses that follow the story:
  short after the hook, longer before the answer to the hook's question and before the takeaway.
- Beat grid: one tempo and phase per video, chosen so the scene cuts sit on the music's eighth notes;
  each cut is then nudged (at most ~0.14 s, never into a spoken word) onto the grid.
- Ducking: the music dips under the voice and comes back up in the pauses (planned from the word
  timings, so it starts to dip just before a word instead of reacting late like a compressor).
"""
from __future__ import annotations

import math
import os
import zlib

import numpy as np

CLASSIC = ("classic", "off", "0", "no", "false", "v1", "old")


def enabled() -> bool:
    return os.environ.get("AUDIO", "v3").strip().lower() not in CLASSIC


# --------------------------------------------------------------------------- pacing
LEAD = 0.10                      # silence before the hook's first word
GAPS = {"hook": 0.16, "hook_q": 0.22, "normal": 0.24, "question": 0.34, "payoff": 0.38, "last": 0.32}
SPEED = {"hook": 1.03, "payoff": 0.97, "last": 0.97}


def _payoff(spec) -> int | None:
    loop = ((spec.raw.get("generated") or {}).get("brain") or {}).get("loop") or {}
    p = loop.get("payoff_beat")
    return int(p) if isinstance(p, int) or (isinstance(p, str) and p.isdigit()) else None


def pacing(spec) -> tuple[list[float], list[float]]:
    """(pause after each beat but the last, speed factor per beat). Story-aware: a quick follow-up after
    the hook, a beat of suspense before the hook's question is answered, a breath before the takeaway."""
    n = len(spec.beats)
    payoff = _payoff(spec)
    rnd = np.random.default_rng(zlib.crc32(spec.slug.encode()) & 0xFFFF)
    gaps = []
    for i in range(n - 1):
        say = spec.beats[i].tts_text.strip()
        if i == 0:
            g = GAPS["hook_q"] if say.endswith("?") else GAPS["hook"]
        elif payoff and i == payoff - 2:
            g = GAPS["payoff"]
        elif i == n - 2:
            g = GAPS["last"]
        elif say.endswith("?"):
            g = GAPS["question"]
        else:
            g = GAPS["normal"] + float(rnd.uniform(-0.025, 0.025))
        gaps.append(round(g, 3))
    speeds = []
    for i in range(n):
        if i == 0:
            s = SPEED["hook"]
        elif payoff and i == payoff - 1:
            s = SPEED["payoff"]
        elif i == n - 1 and n > 2:
            s = SPEED["last"]
        else:
            s = 1.0
        speeds.append(s)
    return gaps, speeds


def trim(audio: np.ndarray, sr: int, floor_db: float = -42.0, keep_in: float = 0.02,
         keep_out: float = 0.05) -> tuple[np.ndarray, float]:
    """Cut the engine's leading and trailing silence; returns (audio, seconds cut from the start)."""
    if len(audio) < sr // 10:
        return audio, 0.0
    a = np.abs(audio.astype(np.float32))
    win = max(1, int(0.005 * sr))
    env = np.convolve(a, np.ones(win, np.float32) / win, mode="same")
    thr = float(env.max()) * 10 ** (floor_db / 20)
    on = np.flatnonzero(env > thr)
    if not len(on):
        return audio, 0.0
    s = max(0, int(on[0]) - int(keep_in * sr))
    e = min(len(audio), int(on[-1]) + int(keep_out * sr))
    out = audio[s:e].astype(np.float32).copy()
    f = min(len(out) // 2, int(0.006 * sr))
    if f:
        out[:f] *= np.linspace(0, 1, f, dtype=np.float32)
        out[-f:] *= np.linspace(1, 0, f, dtype=np.float32)
    return out, s / sr


# --------------------------------------------------------------------------- moods (music per series)
# bpm range for the grid fit; the rest drives music.render_music_v3
MOODS: dict[str, dict] = {
    "ai myth vs fact": {"name": "playful", "bpm": (100, 112), "key": "D",
                        "progression": [[0, "maj"], [7, "sus4"], [9, "min7"], [5, "maj7"]],
                        "kick": "half", "hats": "off", "clap": True, "bass": "root8", "plucks": True,
                        "pattern": [0, 2, 1, 2, 3, 2, 1, 2], "bright": 0.55, "cutoff": 2600, "reverb": 2.2, "wet": 0.3},
    "how it works in 30s": {"name": "curious", "bpm": (90, 102), "key": "E",
                            "progression": [[0, "add9"], [5, "maj7"], [9, "min7"], [7, "sus2"]],
                            "kick": "sparse", "hats": "eighths", "clap": False, "bass": "root4", "plucks": True,
                            "pattern": [0, 1, 2, 3, 2, 1, 2, 3], "bright": 0.6, "cutoff": 3000, "reverb": 3.0, "wet": 0.4},
    "scam alert": {"name": "tense", "bpm": (104, 118), "key": "A",
                   "progression": [[0, "min"], [8, "maj"], [3, "maj"], [10, "sus2"]],
                   "kick": "four", "hats": "eighths", "clap": False, "bass": "pulse8", "plucks": False, "tick": True,
                   "bright": 0.45, "cutoff": 2000, "reverb": 2.0, "wet": 0.28},
    "tech you use daily": {"name": "upbeat", "bpm": (106, 120), "key": "F",
                           "progression": [[0, "maj9"], [9, "min7"], [5, "6"], [7, "sus4"]],
                           "kick": "four", "hats": "off", "clap": True, "bass": "root8", "plucks": True,
                           "pattern": [0, 2, 3, 2, 1, 2, 3, 1], "bright": 0.55, "cutoff": 2800, "reverb": 2.4, "wet": 0.32},
    "ai news explained": {"name": "newsy", "bpm": (96, 110), "key": "G",
                          "progression": [[0, "min7"], [5, "sus2"], [8, "maj7"], [10, "sus4"]],
                          "kick": "half", "hats": "sixteenths", "clap": False, "bass": "root4", "plucks": True,
                          "pattern": [0, 3, 1, 3, 2, 3, 1, 3], "bright": 0.5, "cutoff": 2400, "reverb": 2.6, "wet": 0.34},
}
# videos outside the five series keep their preset's mood (calm / warm / bright / drive)
LEGACY_MOODS = {"calm": ((84, 96), "sparse", "eighths", False, "root4"), "warm": ((88, 100), "sparse", "eighths", False, "root4"),
                "bright": ((96, 108), "half", "off", True, "root8"), "drive": ((104, 116), "four", "eighths", False, "pulse8")}


def mood_for(spec) -> dict:
    m = MOODS.get(str(spec.raw.get("series") or "").strip().lower())
    if m:
        return dict(m)
    cfg = dict(spec.style.get("music", {}))
    bpm = float(cfg.get("bpm", 88))
    name = "calm" if bpm < 76 else "warm" if bpm < 84 else "bright" if bpm < 94 else "drive"
    rng, kick, hats, clap, bass = LEGACY_MOODS[name]
    return {"name": name, "bpm": rng, "key": cfg.get("key", "D"),
            "progression": cfg.get("progression") or [[0, "maj7"], [9, "min7"], [5, "maj7"], [7, "sus4"]],
            "kick": kick, "hats": hats, "clap": clap, "bass": bass, "plucks": bool(cfg.get("plucks", True)),
            "pattern": cfg.get("pattern", [0, 2, 1, 3, 2, 1]), "bright": float(cfg.get("brightness", 0.55)),
            "cutoff": float(cfg.get("cutoff", 2600)), "reverb": float(cfg.get("reverb", 2.6)), "wet": float(cfg.get("wet", 0.33))}


# --------------------------------------------------------------------------- beat grid and cut snapping
def fit_grid(cuts: list[float], bpm_range: tuple[float, float], start_weight: float = 1.0) -> dict:
    """The tempo (within bpm_range) and phase that put the cuts, and the video's first frame, nearest to
    the music's eighth-note grid. Returns bpm, the eighth length, the time of a downbeat and residuals."""
    pts = np.array([0.0] + [float(c) for c in cuts], dtype=np.float64)
    w = np.array([start_weight] + [1.0] * len(cuts))
    lo, hi = bpm_range
    best = None
    for bpm in np.arange(lo, hi + 1e-9, 0.25):
        e = 30.0 / bpm
        ang = 2 * np.pi * (pts % e) / e
        ph = (math.atan2(float((w * np.sin(ang)).sum()), float((w * np.cos(ang)).sum())) / (2 * np.pi)) % 1.0 * e
        res = ((pts - ph + e / 2) % e) - e / 2
        cost = float((w * res ** 2).sum()) + 3.0 * float(np.abs(res[1:]).max() if len(res) > 1 else 0) ** 2
        if best is None or cost < best[0] - 1e-12:
            best = (cost, bpm, e, ph)
    _, bpm, e, ph = best
    # which eighths are the quarter beats, and which quarter starts the bar: as many cuts as possible on
    # beats (most on beats 1 and 3), and a downbeat at the very start of the video
    k = np.round((pts - ph) / e).astype(int)
    score = {}
    for off in range(8):                     # bar = 8 eighths; downbeat at eighth index == off (mod 8)
        pos = (k - off) % 8
        s = 3.0 * float(w[0] * (pos[0] == 0))
        s += float(((pos[1:] == 0) | (pos[1:] == 4)).sum()) * 1.0 + float(((pos[1:] % 2) == 0).sum()) * 0.5
        score[off] = s
    off = max(score, key=lambda o: (score[o], -o))
    beat0 = ph + off * e
    beat0 -= math.ceil(beat0 / (8 * e)) * 8 * e if beat0 > 1e-9 else 0.0   # a downbeat at or before 0
    res = ((pts - ph + e / 2) % e) - e / 2
    return {"bpm": round(float(bpm), 3), "eighth": float(e), "beat": 2 * float(e), "beat0": float(beat0),
            "phase": float(ph), "residuals": [round(float(x), 3) for x in res[1:]]}


def grid_points(grid: dict, t0: float, t1: float) -> np.ndarray:
    e, ph = grid["eighth"], grid["phase"]
    k0, k1 = math.floor((t0 - ph) / e), math.ceil((t1 - ph) / e)
    return ph + e * np.arange(k0, k1 + 1)


def snap(spans: list[tuple[float, float]], grid: dict, timing: dict, max_shift: float = 0.14) -> tuple[list[tuple[float, float]], list[float]]:
    """Move each cut onto the nearest grid point when that is close, never more than 0.05 s into the
    previous beat's last word or 0.04 s after the next beat's first word."""
    beats = timing["beats"]
    starts = [float(s) for s, _ in spans]
    end = float(spans[-1][1])
    shifts = [0.0] * len(starts)
    for k in range(1, len(starts)):
        c = starts[k]
        lo = max(c - max_shift, float(beats[k - 1]["end"]) - 0.05, starts[k - 1] + 0.8)
        hi = min(c + max_shift, float(beats[k]["start"]) + 0.04, (starts[k + 1] if k + 1 < len(starts) else end) - 0.8)
        pts = grid_points(grid, c - 1, c + 1)
        ok = [p for p in pts if lo - 1e-9 <= p <= hi + 1e-9]
        if ok:
            p = float(min(ok, key=lambda x: abs(x - c)))
            shifts[k] = round(p - c, 3)
            starts[k] = round(p, 3)
    out = [(starts[i], starts[i + 1] if i + 1 < len(starts) else end) for i in range(len(starts))]
    return out, shifts


def on_grid(t: float, grid: dict, tol: float = 0.012) -> bool:
    e, ph = grid["eighth"], grid["phase"]
    r = ((t - ph + e / 2) % e) - e / 2
    return abs(r) <= tol


# --------------------------------------------------------------------------- ducking
def speech_regions(words: list[dict], join: float = 0.3) -> list[tuple[float, float]]:
    """Where the voice is talking: word spans, with pauses shorter than `join` filled in."""
    out: list[list[float]] = []
    for w in sorted(words, key=lambda x: x["start"]):
        s, e = float(w["start"]), float(w["end"])
        if out and s - out[-1][1] <= join:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return [(a, b) for a, b in out]


def duck_gain(n: int, sr: int, regions: list[tuple[float, float]], depth_db: float = 8.0,
              attack: float = 0.07, release: float = 0.3, pre: float = 0.09) -> np.ndarray:
    """Per-sample gain for the music: 1 in the pauses, -depth_db under speech; dips `pre` s before each
    word run (look-ahead), glides back up over `release` s after it."""
    rate = 1000
    m = int(math.ceil(n / sr * rate)) + 1
    target = np.ones(m, np.float32)
    low = 10 ** (-depth_db / 20)
    for s, e in regions:
        a, b = max(0, int((s - pre) * rate)), min(m, int(e * rate) + 1)
        target[a:b] = low
    g = np.empty(m, np.float32)
    ka, kr = 1 - math.exp(-1 / (attack * rate)), 1 - math.exp(-1 / (release * rate))
    cur = float(target[0])
    for i in range(m):                       # one-pole smoothing, quicker going down than coming up
        t = float(target[i])
        cur += (t - cur) * (ka if t < cur else kr)
        g[i] = cur
    x = np.arange(n, dtype=np.float64) / sr * rate
    return np.interp(x, np.arange(m), g).astype(np.float32)


def plan(spec, timing: dict, spans: list[tuple[float, float]]) -> dict:
    """The whole audio plan for one video: mood, grid, snapped spans, speech regions, drop point."""
    mood = mood_for(spec)
    cuts = [s for s, _ in spans[1:]]
    grid = fit_grid(cuts, tuple(mood["bpm"]))
    snapped, shifts = snap(spans, grid, timing)
    payoff = _payoff(spec)
    drop = snapped[payoff - 1][0] if payoff and 2 <= payoff <= len(snapped) else None
    voice_end = max((float(w["end"]) for w in timing["words"]), default=float(timing["duration"]))
    return {"mood": mood, "grid": grid, "spans": snapped, "shifts": shifts,
            "on_grid": sum(on_grid(s, grid) for s, _ in snapped[1:]), "cuts": len(snapped) - 1,
            "drop": drop, "voice_end": voice_end, "regions": speech_regions(timing["words"])}


def words_per_minute(timing: dict) -> float:
    words = timing.get("words") or []
    if len(words) < 2:
        return 0.0
    span = float(words[-1]["end"]) - float(words[0]["start"])
    return 60 * len(words) / span if span > 0 else 0.0

