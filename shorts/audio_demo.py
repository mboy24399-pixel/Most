"""Audio TEST (Phase 3): one script made twice, with the classic audio and with the new audio. Both videos,
a before/after sheet (voice, music and scene cuts over time) and a short report go to Telegram.

    python -m shorts audio-demo --telegram            # newest script in specs/
    python -m shorts audio-demo --spec specs/x.json
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np

from . import audio, brain, notify
from .util import FONTS, SPECS, WORK, log


def newest_spec() -> Path | None:
    best = None
    for p in SPECS.glob("*.json"):
        if p.name.startswith(("brain-demo-", "audio-demo-")):
            continue
        try:
            at = (json.loads(p.read_text(encoding="utf-8")).get("generated") or {}).get("at", "")
        except (OSError, ValueError):
            continue
        if best is None or at > best[0]:
            best = (at, p)
    return best[1] if best else None


def _env(path: Path, hop: float = 0.02) -> tuple[np.ndarray, float]:
    """RMS envelope (dBFS) of a WAV file, one value per `hop` seconds."""
    import soundfile as sf
    x, sr = sf.read(path, dtype="float32", always_2d=True)
    x = np.asarray(x, dtype=np.float32)
    mono = x.mean(axis=1) if x.ndim == 2 else x
    h = max(1, int(hop * sr))
    n = len(mono) // h
    r = np.sqrt((mono[: n * h].reshape(n, h) ** 2).mean(axis=1) + 1e-12)
    return 20 * np.log10(r), hop


def _layers(wd: Path, v3: bool) -> dict:
    """Voice and music envelopes as heard in the final mix, plus the plan data the sheet needs."""
    mix = json.loads((wd / "mix" / "mix.json").read_text(encoding="utf-8"))
    voice, hop = _env(wd / "mix" / "voice48.wav")
    if v3:
        music, _ = _env(wd / "mix" / "music_ducked.wav")
    else:
        music, _ = _env(wd / "music" / "music.wav")
        music = music + float(mix.get("music_gain_db", 0))
    final_gain = 0.0                         # both layers are shown at the level of the voice (0 dB = voice)
    ref = float(np.percentile(voice[voice > -60], 90)) if (voice > -60).any() else 0.0
    timing = json.loads((wd / "voice" / "timing.json").read_text(encoding="utf-8"))
    tl_path = wd / "audit" / "timeline.json"
    cuts = [b["span"][0] for b in json.loads(tl_path.read_text(encoding="utf-8"))["beats"][1:]] if tl_path.exists() else []
    ev_path = wd / "events" / "events.json"
    events = json.loads(ev_path.read_text(encoding="utf-8")) if ev_path.exists() else []
    qa = json.loads((wd / "qa.json").read_text(encoding="utf-8")) if (wd / "qa.json").exists() else {}
    return {"voice": voice - ref + final_gain, "music": music - ref, "hop": hop, "timing": timing, "cuts": cuts,
            "events": events, "mix": mix, "qa": qa}


def sheet(old: dict, new: dict, grid: dict | None, out: Path) -> Path:
    """Two rows (before, after): voice in white, music in gold, scene cuts as lines (green when the cut
    is on the music's beat), the beat grid as ticks; the numbers that changed on the right."""
    from PIL import Image, ImageDraw, ImageFont

    def font(name: str, size: int):
        return ImageFont.truetype(str(FONTS / name), size)
    W, row_h, plot_w, x0 = 1600, 560, 980, 40
    S = Image.new("RGB", (W, 120 + 2 * row_h + 40), (14, 14, 20))
    d = ImageDraw.Draw(S)
    big, mid, small = font("Montserrat-Black.ttf", 44), font("Montserrat-Bold.ttf", 28), font("Poppins-SemiBold.ttf", 24)
    d.text((x0, 30), "AUDIO: PEHLE vs AB", font=big, fill=(255, 210, 90))
    dur = max(len(old["voice"]) * old["hop"], len(new["voice"]) * new["hop"])

    def row(y: int, title: str, L: dict, colour, lines: list[str], v3: bool) -> None:
        d.text((x0, y), title, font=mid, fill=colour)
        top, h = y + 50, 420
        d.rectangle([x0, top, x0 + plot_w, top + h], outline=(60, 60, 70), width=2)
        sx = plot_w / dur

        def ypos(db: float) -> float:                       # +6 dB at the top, -40 dB at the bottom
            return top + h * (6 - max(-40.0, min(6.0, db))) / 46
        for db in (0, -10, -20, -30):
            yy = ypos(db)
            d.line([(x0, yy), (x0 + plot_w, yy)], fill=(36, 36, 46), width=1)
            d.text((x0 + plot_w + 8, yy - 12), f"{db:+d}" if db else "0 = voice", font=small, fill=(110, 110, 125))
        # the voice as a soft grey area (smoothed over 60 ms), the music as a bold gold line on top
        k3 = max(1, int(0.06 / L["hop"]))
        v = np.convolve(L["voice"], np.ones(k3) / k3, mode="same")
        m = np.convolve(L["music"], np.ones(k3) / k3, mode="same")
        xs = x0 + np.arange(len(v)) * L["hop"] * sx
        area = [(float(x0), float(top + h))] + [(float(x), float(ypos(float(y)))) for x, y in zip(xs, v)] + [(float(xs[-1]), float(top + h))]
        d.polygon(area, fill=(120, 124, 140))
        d.line([(float(x), float(ypos(float(y)))) for x, y in zip(xs, m)], fill=(255, 196, 70), width=5)
        if v3 and grid:                                     # the beat grid: one tick per beat
            b = grid["beat"]
            t = grid["beat0"]
            while t < dur:
                if t >= 0:
                    d.line([(x0 + t * sx, top + h - 22), (x0 + t * sx, top + h)], fill=(160, 160, 180), width=2)
                t += b
        for c in L["cuts"]:
            ok = v3 and grid is not None and audio.on_grid(c, grid)
            d.line([(x0 + c * sx, top), (x0 + c * sx, top + h)], fill=(90, 220, 140) if ok else (235, 95, 95), width=3)
        ty = top
        for ln in lines:
            d.text((x0 + plot_w + 150, ty), ln, font=small, fill=(225, 225, 232))
            ty += 36
    o_qa, n_qa = old["qa"].get("loudness", {}), new["qa"].get("loudness", {})
    o_gaps = old["timing"].get("pacing", {}).get("gaps") or []
    n_gaps = new["timing"].get("pacing", {}).get("gaps") or []
    n_on = sum(audio.on_grid(c, grid) for c in new["cuts"]) if grid else 0
    kinds = {}
    for e in new["events"]:
        kinds[e.get("kind")] = kinds.get(e.get("kind"), 0) + 1
    row(110, "PEHLE: purana audio", old, (200, 200, 210), [
        f"Loudness: {o_qa.get('I', 0):.1f} LUFS",
        "Music: ek jaisa, hamesha",
        f"{-float(old['mix'].get('music_below_voice_lu', 20)):.0f} LU (voice se neeche)",
        "Pauses: " + (f"sab {o_gaps[0]:.2f}s" if o_gaps else "-"),
        "Beat grid: nahi",
        f"Cuts beat pe: -/{len(old['cuts'])}",
    ], False)
    row(110 + row_h, "AB: naya audio", new, (255, 210, 90), [
        f"Loudness: {n_qa.get('I', 0):.1f} LUFS",
        "Music: bolte waqt neeche,",
        "rukte hi upar (ducking)",
        "Pauses: " + (f"{min(n_gaps):.2f}-{max(n_gaps):.2f}s" if n_gaps else "-"),
        f"Beat: {grid['bpm']:.0f} bpm" if grid else "Beat: -",
        f"Cuts beat pe: {n_on}/{len(new['cuts'])}",
        f"Sounds: {sum(kinds.values())} ({kinds.get('reframe', 0)} camera thumps)",
    ], True)
    d.text((x0, 120 + 2 * row_h - 10), "grey = awaaz   peela = music   hari line = cut beat pe   laal = beat se bahar   neeche ticks = beat",
           font=small, fill=(150, 150, 165))
    S.save(out, quality=90)
    return out


def run(spec_path: str | None = None, telegram: bool = False, date: str | None = None) -> int:
    from .pipeline import produce
    path = Path(spec_path) if spec_path else newest_spec()
    if not path or not path.exists():
        log.error("audio-demo: no script found in specs/")
        return 2
    data = json.loads(path.read_text(encoding="utf-8"))
    title = data.get("title") or data.get("slug", "")
    guessed = ""
    if data.get("series") not in brain.SERIES:             # older scripts: pick the nearest series for the look
        guessed = brain.guess_series(title, " ".join(b.get("say", "") for b in data.get("beats", [])[:2]))
        data["series"] = guessed
    base = f"audio-demo-{data['slug']}"[:52]
    date = date or brain._date(None).strftime("%Y%m%d")
    keep = {k: os.environ.get(k) for k in ("AUDIO", "MOTION_FPS")}
    results = {}
    try:
        for tag, mode, fps, n in (("old", "classic", "30", 2), ("new", "v3", keep["MOTION_FPS"], 1)):
            os.environ["AUDIO"] = mode
            if fps:
                os.environ["MOTION_FPS"] = fps
            else:
                os.environ.pop("MOTION_FPS", None)
            spec = json.loads(json.dumps(data))
            spec["slug"] = base + ("-old" if tag == "old" else "")
            results[tag] = produce(spec, n, date)
    finally:
        for k, v in keep.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
    new_res, old_res = results["new"], results["old"]
    if new_res.status != "passed":
        log.error(f"audio-demo: the new video failed QA ({new_res.error[:200]})")
    grid = (new_res.audio or {}).get("grid")
    out = WORK / "audio-demo"
    out.mkdir(parents=True, exist_ok=True)
    img = None
    try:
        old_l, new_l = _layers(WORK / (base + "-old"), False), _layers(WORK / base, True)
        img = sheet(old_l, new_l, grid, out / "before_after_audio.jpg")
        text = report(title, data["series"], guessed, old_l, new_l, new_res)
    except Exception as e:  # noqa: BLE001 - a failed comparison still reports what happened
        log.warning(f"audio-demo: no before/after sheet ({type(e).__name__}: {e})")
        text = (f"🎧 TEST: Audio (Phase 3) - naya video: {'PASS' if new_res.status == 'passed' else 'FAIL'}"
                f"\n{new_res.error[:300]}\nFallbacks: {'; '.join(new_res.fallbacks)[:600]}")
    print(text, flush=True)
    if telegram and notify.configured():
        chat = os.environ["TELEGRAM_CHAT_ID"].strip()
        for res, cap in ((new_res, "🎧 TEST AB: naya audio (Phase 3) - headphones/speaker on karke suno"),
                         (old_res, "PEHLE: purana audio (same script) - farak suno")):
            if res.mp4 and res.mp4.exists():
                notify._ok(notify._call("sendVideo", {"chat_id": chat, "supports_streaming": "true", "caption": cap},
                                        {"video": (res.mp4.name, res.mp4)}), f"audio demo {cap[:12]}")
        if img:
            notify._ok(notify._call("sendPhoto", {"chat_id": chat, "caption": "Before/after: awaaz, music aur cuts"},
                                    {"photo": (img.name, img)}), "audio demo sheet")
        notify._ok(notify._call("sendMessage", {"chat_id": chat, "text": text[:4000]}), "audio demo report")
    return 0 if new_res.status == "passed" else 1


def report(title: str, series: str, guessed: str, old: dict, new: dict, res) -> str:
    plan = res.audio or {}
    grid = plan.get("grid") or {}
    gaps = new["timing"].get("pacing", {}).get("gaps") or []
    speeds = new["timing"].get("pacing", {}).get("speeds") or []
    kinds = {}
    for e in new["events"]:
        kinds[e.get("kind")] = kinds.get(e.get("kind"), 0) + 1
    o_l, n_l = old["qa"].get("loudness", {}), new["qa"].get("loudness", {})
    lines = ["🎧 TEST: Audio (Phase 3) - post mat karna, sirf suno", "",
             f"Script: {title}",
             f"Series: {series}" + (" (is test ke liye andaaza)" if guessed else ""),
             f"Music: {plan.get('mood', '-')} groove, {grid.get('bpm', 0):.0f} bpm, apna banaya (koi copyright nahi)", "",
             "Kya badla:",
             f" • Loudness: {o_l.get('I', 0):.1f} -> {n_l.get('I', 0):.1f} LUFS (target -14), peak {n_l.get('TP', 0):.1f} dBTP",
             f" • Pauses: pehle sab {(old['timing'].get('pacing', {}).get('gaps') or [0])[0]:.2f}s; ab story ke hisaab se "
             + ", ".join(f"{g:.2f}" for g in gaps) + "s",
             f" • Speed: hook {speeds[0]:.2f}x, answer/takeaway {min(speeds):.2f}x" if speeds else " • Speed: -",
             f" • Music awaaz ke neeche {-new['mix'].get('music_ducked_lu', -19):.0f} LU, pause mein {-new['mix'].get('music_open_lu', -11):.0f} LU (ducking)",
             f" • Cuts beat pe: {plan.get('on_grid', 0)}/{plan.get('cuts', 0)} (sabse zyada {max(map(abs, plan.get('shifts') or [0])):.2f}s khiske)",
             f" • Sounds: {sum(kinds.values())} total - camera thumps {kinds.get('reframe', 0)}, "
             f"badge sting {sum(v for k, v in kinds.items() if str(k).startswith('badge_'))}, whoosh {kinds.get('whoosh', 0) + kinds.get('whoosh_s', 0)}, "
             f"pops {kinds.get('pop', 0)}",
             f" • Awaaz: voice chain (saaf, phone speaker pe clear)", "",
             f"Video QA: {'PASS' if res.status == 'passed' else 'FAIL ' + res.error[:120]}"]
    return "\n".join(lines)
