"""Quality gate: a video is only 'done' when every check here passes."""
from __future__ import annotations

import json
from fractions import Fraction
from pathlib import Path

import numpy as np

from .assemble import _esc, measure
from .util import FONTS, FPS, H, W, run

MIN_DUR, MAX_DUR = 20.0, 45.0


def probe(path: Path) -> dict:
    out = run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", path], quiet=True).stdout
    return json.loads(out)


def _frames(src: list, times: list[float], w: int, h: int, pre: str = "") -> np.ndarray:
    """Grab the frames at `times` (seconds) as grayscale arrays, in one ffmpeg call."""
    sel = "+".join(f"eq(n\\,{int(round(t * FPS))})" for t in times)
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


def check(video: Path, expected: float, tokens: list[dict], ass: Path, refs: list | None = None) -> dict:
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
    need("fps_30", bool(v) and Fraction(v.get("r_frame_rate", "0/1")) == FPS, v.get("r_frame_rate"))
    need("audio_aac", a.get("codec_name") == "aac", a.get("codec_name"))
    need("audio_48k_stereo", (a.get("sample_rate"), a.get("channels")) == ("48000", 2),
         f"{a.get('sample_rate')} Hz / {a.get('channels')} ch")
    need("duration_20_45s", MIN_DUR <= dur <= MAX_DUR, round(dur, 2))
    need("duration_matches_plan", abs(dur - expected) < 0.2, f"{dur:.2f}s vs planned {expected:.2f}s")
    nb = int(v.get("nb_frames", 0) or 0)
    need("frame_count", abs(nb - round(expected * FPS)) <= 2, nb)

    loud = measure(video)
    rep["loudness"] = loud
    need("loudness_-16_LUFS", -17.5 <= loud["I"] <= -14.5, f"{loud['I']:.1f} LUFS")
    need("no_clipping_true_peak", loud["TP"] <= -1.0, f"{loud['TP']:.1f} dBTP")

    # blank/black frames: the first frame, then one every 0.5 s
    times = [0.0] + [k / 2 for k in range(1, int(dur * 2))]
    fr = _frames(["-i", video], times, 270, 480)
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
        ref = _frames(["-f", "lavfi", "-i", f"color=black:s={W}x{H}:r={FPS}:d={dur:.2f}"], when, W, H,
                      pre=f"ass=filename='{_esc(ass)}':fontsdir='{_esc(FONTS)}'")
    got = _frames(["-i", video], when, W, H)
    hits, checked = 0, 0
    for r_, g_ in zip(ref, got):
        mask = r_ > 160                       # caption fill pixels in the reference render
        if mask.sum() < 400:
            continue
        checked += 1
        hits += float(np.abs(r_[mask].astype(int) - g_[mask].astype(int)).mean()) < 40
    need("captions_burned_in", checked > 0 and hits >= max(1, int(0.8 * checked)),
         f"{hits}/{checked} sampled caption moments match on screen")
    rep["passed"] = not rep["failures"]
    rep["duration"] = round(dur, 2)
    rep["size_mb"] = round(video.stat().st_size / 1e6, 2)
    return rep
