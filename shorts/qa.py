"""Quality gate: a video is only 'done' when every check here passes."""
from __future__ import annotations

import json
from fractions import Fraction
from pathlib import Path

import numpy as np

from .assemble import _esc, measure
from .util import FONTS, FPS, H, W, run

MIN_DUR, MAX_DUR = 20.0, 46.5        # hard limits of the QA gate
TARGET_V4 = (39.5, 45.5, 42.5)       # Phase 5 scripts: the voice is fitted into 40-45 s (low, high, aim)
TARGET_LEGACY = (20.5, 44.5, 30.0)   # older 25-35 s scripts


def duration_window(raw: dict) -> tuple[float, float, float]:
    """(low, high, aim) seconds for a spec: 40-45 s for Phase 5 scripts, the old window for older ones."""
    return TARGET_V4 if str((raw or {}).get("length", "")) == "40-45" else TARGET_LEGACY

# ----------------------------------------------------------------------------- text audit (motion engine)
# Facebook Reels draws its own interface over these boxes of a 1080x1920 video (top bar, the button rail on
# the right, the page name and caption block at the bottom); our text must stay clear of them.
FB_ZONES = [("top bar", (0, 0, 1080, 120)), ("right buttons", (960, 1120, 1080, 1700)),
            ("bottom caption area", (0, 1650, 1080, 1920))]
MIN_SCENE_PX, MIN_CAPTION_PX = 26.0, 48.0      # smallest readable text height (font px on a 1080 frame)
MIN_CONTRAST = 2.4                             # WCAG-style ratio, for text without an outline
MAX_OVERLAP = 0.2                              # share of the smaller text box another text may cover
MOVING_TEXT = {"collapse", "pile", "dominoes", "warp", "swarm"}   # labels on flying debris may leave the frame


def _area(b) -> float:
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def _inter(a, b) -> float:
    return _area((max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])))


def text_issues(frames: list[dict], final: set[float] | None = None) -> list[dict]:
    """Problems in the engine's text audit. Clipping and Facebook UI zones count on every sampled frame;
    size, overlap and contrast only on each beat's settled (final) frame, after entrances finish."""
    out: list[dict] = []

    def add(fr, kind, it, detail):
        out.append({"t": fr["t"], "beat": fr["beat"], "type": fr["type"], "kind": kind, "text": it["s"][:40], "detail": detail})

    for fr in frames:
        if fr.get("transition"):
            continue
        settled = final is None or any(abs(fr["t"] - f) < 0.02 for f in final)
        items = fr["items"]
        for it in items:
            b = it["box"]
            if (b[0] < -2 or b[1] < -2 or b[2] > 1082 or b[3] > 1922) and fr["type"] not in MOVING_TEXT:
                add(fr, "clipped", it, f"box {b}")
            for name, z in FB_ZONES:
                if _inter(b, z) > max(150.0, 0.08 * _area(b)):
                    add(fr, "zone", it, f"under the {name}")
            if not settled:
                continue
            lim = MIN_CAPTION_PX if it["layer"] == "caption" else MIN_SCENE_PX
            if it["size"] < lim:
                add(fr, "small", it, f"{it['size']:.0f}px < {lim:.0f}px")
            if it.get("contrast") is not None and it["contrast"] < MIN_CONTRAST and not it.get("outlined") and not it.get("shadow"):
                add(fr, "contrast", it, f"contrast {it['contrast']:.2f}")
        if settled:
            for i, a in enumerate(items):
                for b in items[i + 1:]:
                    if a["s"] == b["s"]:
                        continue
                    sm = min(_area(a["box"]), _area(b["box"])) or 1.0
                    if _inter(a["box"], b["box"]) > MAX_OVERLAP * sm:
                        add(fr, "overlap", a, f"overlaps '{b['s'][:30]}'")
    return out


def audit_times(spans: list[tuple[float, float]], tr_in: float = 0.2) -> tuple[list[float], set[float]]:
    """Two looks per beat: mid-way, and settled just before the next transition."""
    times, final = [], set()
    for s0, s1 in spans:
        d = s1 - s0
        a = round(s0 + 0.62 * d, 3)
        b = round(max(s0 + 0.3, s1 - tr_in - 0.12), 3)
        times += [a, b]
        final.add(b)
    return times, final


def probe(path: Path) -> dict:
    out = run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", path], quiet=True).stdout
    return json.loads(out)


def _frames(src: list, times: list[float], w: int, h: int, pre: str = "", fps: int = FPS) -> np.ndarray:
    """Grab the frames at `times` (seconds) as grayscale arrays, in one ffmpeg call."""
    sel = "+".join(f"eq(n\\,{int(round(t * fps))})" for t in times)
    vf = (pre + "," if pre else "") + f"select='{sel}',scale={w}:{h}:flags=area,format=gray"
    raw = run(["ffmpeg", "-v", "error", *src, "-vf", vf, "-fps_mode", "passthrough",
               "-f", "rawvideo", "pipe:1"], quiet=True).stdout
    return np.frombuffer(raw, dtype=np.uint8).reshape(-1, h, w)


def caption_times(tokens: list[dict]) -> list[float]:
    """Moments (mid-word) at which burned-in captions are compared with a reference render."""
    picks = [t for t in tokens if t["end"] - t["start"] > 0.12]
    picks = picks[:: max(1, len(picks) // 10)][:10]
    return [round((t["start"] + t["end"]) / 2, 2) for t in picks]


def _ref_frames(refs: list) -> np.ndarray:
    from PIL import Image
    return np.stack([np.asarray(Image.open(p).convert("L").resize((W, H))) for _, p in refs])


HOLD_MAX = 2.6            # seconds without a visible change (the retention rule says 2.5; 0.1 s for sampling)
CHANGE_LEVEL, CHANGE_PIXELS = 30, 0.045   # a "visible change": 4.5% of the picture (captions masked) moves by
                                          # over 30 grey levels within 0.5 s; slow drift stays near 2%


def motion_stats(video: Path, dur: float, hz: int = 10) -> dict:
    """One small decode (10 fps, 108x192 grey): black frames, frozen stretches, and the longest stretch
    without a visible change (new element, cut, punch-in, big movement)."""
    raw = run(["ffmpeg", "-v", "error", "-i", video, "-vf", f"fps={hz},scale=108:192:flags=area,format=gray",
               "-f", "rawvideo", "pipe:1"], quiet=True).stdout
    fr = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 192, 108).astype(np.int16)
    if len(fr) < hz:
        return {"samples": len(fr), "black": [], "frozen_max": 0.0, "longest_hold": 0.0, "hold_at": 0.0, "changes": 0}
    means, stds = fr.mean((1, 2)), fr.std((1, 2))
    black = [round(i / hz, 2) for i in range(len(fr)) if means[i] < 8 and stds[i] < 5]
    same = np.abs(np.diff(fr, axis=0)).max((1, 2)) <= 1
    run_, frozen = 0, 0
    for x in same:
        run_ = run_ + 1 if x else 0
        frozen = max(frozen, run_)
    k = max(1, hz // 2)
    vis = fr.copy()
    vis[:, 125:160, :] = 0                 # the caption band changes every word: not a visual change
    vis[:, :2, :] = 0                      # progress bar
    ch = (np.abs(vis[k:] - vis[:-k]) > CHANGE_LEVEL).mean((1, 2))
    # a sparse frame (a terminal on a dark background) changes fewer pixels for the same visible move:
    # the bar is 30% of what is on screen, between 2% and 4.5% of the frame
    med = np.median(vis[k:], axis=(1, 2), keepdims=True)
    content = (np.abs(vis[k:] - med) > CHANGE_LEVEL).mean((1, 2))
    bar = np.clip(0.3 * content, 0.02, CHANGE_PIXELS)
    ev = [0.0] + [(i + k) / hz for i in range(len(ch)) if ch[i] > bar[i]] + [len(fr) / hz]
    gaps = np.diff(ev)
    j = int(np.argmax(gaps))
    return {"samples": len(fr), "black": black, "frozen_max": round(frozen / hz, 2), "longest_hold": round(float(gaps[j]), 2),
            "hold_at": round(ev[j], 2), "changes": len(ev) - 2}


def check(video: Path, expected: float, tokens: list[dict], ass: Path, refs: list | None = None,
          engine: str = "pillow", audit: dict | None = None, interrupts: list | None = None,
          loud_target: float = -16.0, beat_grid: tuple | None = None, dur_range: tuple | None = None) -> dict:
    """Run every check; returns a report with `passed` and a list of `failures`."""
    rep: dict = {"file": video.name, "checks": {}, "failures": []}

    def need(name: str, ok: bool, detail) -> None:
        rep["checks"][name] = {"ok": bool(ok), "detail": detail}
        if not ok:
            rep["failures"].append(f"{name}: {detail}")

    info = probe(video)
    vs = [s for s in info["streams"] if s["codec_type"] == "video"]
    aus = [s for s in info["streams"] if s["codec_type"] == "audio"]
    v, a = (vs[0] if vs else {}), (aus[0] if aus else {})
    dur = float(info.get("format", {}).get("duration", 0))
    need("video_h264", v.get("codec_name") == "h264", v.get("codec_name"))
    need("size_1080x1920", (v.get("width"), v.get("height")) == (W, H), f"{v.get('width')}x{v.get('height')}")
    need("pix_fmt_yuv420p", v.get("pix_fmt") == "yuv420p", v.get("pix_fmt"))
    rf, af = Fraction(v.get("r_frame_rate", "0/1") or "0/1"), Fraction(v.get("avg_frame_rate", "0/1") or "0/1")
    fps = int(round(float(rf))) if rf else FPS
    need("fps_30_or_60_constant", bool(v) and rf in (30, 60) and rf == af, f"{v.get('r_frame_rate')} (avg {v.get('avg_frame_rate')})")
    need("audio_aac", a.get("codec_name") == "aac", a.get("codec_name"))
    need("audio_48k_stereo", (a.get("sample_rate"), a.get("channels")) == ("48000", 2),
         f"{a.get('sample_rate')} Hz / {a.get('channels')} ch")
    lo, hi = dur_range or (MIN_DUR, MAX_DUR)
    need("duration_in_range", lo <= dur <= hi, f"{round(dur, 2)}s (allowed {lo:g}-{hi:g}s)")
    need("duration_matches_plan", abs(dur - expected) < 0.2, f"{dur:.2f}s vs planned {expected:.2f}s")
    nb = int(v.get("nb_frames", 0) or 0)
    need("frame_count", abs(nb - round(expected * fps)) <= 2, nb)

    loud = measure(video)
    rep["loudness"] = loud
    tol = 1.5 if loud_target <= -15.5 else 1.0          # Phase 3 aims for -14 LUFS and holds it tighter
    need(f"loudness_{loud_target:.0f}_LUFS", loud_target - tol <= loud["I"] <= loud_target + tol, f"{loud['I']:.1f} LUFS")
    need("no_clipping_true_peak", loud["TP"] <= -1.0, f"{loud['TP']:.1f} dBTP")

    # blank/black frames: the first frame, then one every 0.5 s
    times = [0.0] + [k / 2 for k in range(1, int(dur * 2))]
    fr = _frames(["-i", video], times, 270, 480, fps=fps)
    flat = fr.reshape(len(fr), -1).astype(np.float32)
    stds, means = flat.std(1), flat.mean(1)
    blank = [round(times[i], 2) for i in range(len(fr)) if stds[i] < 6 or means[i] < 6]
    need("no_blank_frames", len(fr) >= len(times) - 1 and not blank,
         f"{len(fr)} frames sampled, min contrast {stds.min():.1f}" + (f", blank at {blank}" if blank else ""))

    # burned captions: render the .ass alone, then compare those caption pixels in the video
    if refs:                               # the motion engine drew its own captions: compare with its render
        when = [float(t) for t, _ in refs]
        ref = _ref_frames(refs)
    else:
        when = caption_times(tokens)
        ref = _frames(["-f", "lavfi", "-i", f"color=black:s={W}x{H}:r={fps}:d={dur:.2f}"], when, W, H,
                      pre=f"ass=filename='{_esc(ass)}':fontsdir='{_esc(FONTS)}'", fps=fps)
    got = _frames(["-i", video], when, W, H, fps=fps)
    hits, checked = 0, 0
    for r_, g_ in zip(ref, got):
        mask = r_ > 160                       # caption fill pixels in the reference render
        if mask.sum() < 400:
            continue
        checked += 1
        hits += float(np.abs(r_[mask].astype(int) - g_[mask].astype(int)).mean()) < 40
    need("captions_burned_in", checked > 0 and hits >= max(1, int(0.8 * checked)),
         f"{hits}/{checked} sampled caption moments match on screen")

    # motion: no black or frozen frames; something visibly changes at least every 2.5 s
    mv = motion_stats(video, dur)
    rep["motion"] = mv
    need("no_black_frames", not mv["black"], f"black at {mv['black'][:5]}" if mv["black"] else "none")
    need("no_frozen_frames", mv["frozen_max"] <= 0.5, f"longest frozen stretch {mv['frozen_max']}s")
    hold = f"longest hold {mv['longest_hold']}s (from {mv['hold_at']}s), {mv['changes']} changes"
    if engine == "motion":
        need("visual_change_every_2_5s", mv["longest_hold"] <= HOLD_MAX, hold)
    else:                                   # the Pillow fallback is the safety net: reported, not enforced
        rep["checks"]["visual_change_every_2_5s"] = {"ok": mv["longest_hold"] <= HOLD_MAX, "detail": hold + " (fallback: not enforced)"}
    if audit is not None:
        need("text_audit", bool(audit.get("passed")), "all text readable" + (f"; simplified: {len(audit['fixes'])} beat(s)" if audit.get("fixes") else ""))
    if beat_grid:                           # report only: how many scene cuts sit on the music's beat grid
        from .audio import on_grid
        grid, cuts = beat_grid
        hits = sum(on_grid(c, grid) for c in cuts)
        rep["checks"]["cuts_on_beat"] = {"ok": True, "detail": f"{hits}/{len(cuts)} scene cuts on the beat ({grid['bpm']:.1f} bpm)"}
    if interrupts:                          # a rhythm-breaking scene or a hard cut at least every 8 s
        marks = sorted(float(x) for x in interrupts) + [dur]
        gap = max(b - a for a, b in zip(marks, marks[1:])) if len(marks) > 1 else dur
        need("pattern_interrupt_every_8s", gap <= 8.5, f"longest stretch {gap:.1f}s, {len(interrupts)} interrupts")
    size_mb = video.stat().st_size / 1e6
    need("size_under_48MB", size_mb < 48, f"{size_mb:.1f} MB (Telegram limit 50 MB)")
    rep["passed"] = not rep["failures"]
    rep["duration"] = round(dur, 2)
    rep["size_mb"] = round(size_mb, 2)
    rep["fps"] = fps
    return rep
