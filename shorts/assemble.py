"""Audio mixing/loudness and the single-pass ffmpeg render."""
from __future__ import annotations

import json
import math
import re
import subprocess
import time
from pathlib import Path

from .util import FONTS, FPS, H, W, CommandError, log, redact, run

LOUD_I, LOUD_TP, LOUD_LRA = -16.0, -1.5, 11.0
LOUD_I_V3 = -14.0                 # Phase 3: -14 LUFS integrated, true peak kept at -1.5 dBTP
# Phase 3 voice chain: rumble out, a little less boom, more presence and air, sibilance tamed, then a
# gentle compressor so every word sits at the same level on a phone speaker
VOICE_CHAIN = ("highpass=f=75,equalizer=f=260:t=q:w=1.2:g=-2,equalizer=f=3300:t=q:w=1.1:g=2.5,"
               "treble=g=1.5:f=9000,deesser=i=0.3,"
               "acompressor=threshold=0.1:ratio=2.5:attack=6:release=140:makeup=1.5")
MUSIC_OPEN_LU, MUSIC_DUCK_DB, SFX_DUCK_DB = -11.0, 8.0, 3.0


def measure(path: Path) -> dict:
    """Integrated loudness (LUFS), true peak (dBTP) and LRA via ffmpeg's ebur128."""
    p = run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-filter_complex", "ebur128=peak=true",
             "-f", "null", "-"], quiet=True)
    err = p.stderr.decode("utf-8", "replace")
    summary = err[err.rfind("Summary:"):]

    def grab(label: str) -> float:
        m = re.search(label + r":\s+(-?[\d.]+|-inf)", summary)
        if not m:
            raise RuntimeError(f"ebur128: no {label} in output for {path.name}")
        return float("-inf") if m.group(1) == "-inf" else float(m.group(1))

    return {"I": grab("I"), "LRA": grab("LRA"), "TP": grab("Peak")}


def _loudnorm_json(stderr: bytes) -> dict:
    text = stderr.decode("utf-8", "replace")
    blob = text[text.rfind("{"): text.rfind("}") + 1]
    return json.loads(blob)


def mix_audio(voice: Path, music: Path, sfx: Path | None, out: Path, music_db: float, sfx_db: float) -> dict:
    """Mix voice + music bed (+ sfx) with the bed `music_db` LU under the voice, then loudnorm."""
    stage = out.parent
    v48 = stage / "voice48.wav"
    run(["ffmpeg", "-y", "-v", "error", "-i", voice, "-af", "aresample=48000:resampler=soxr,pan=stereo|c0=c0|c1=c0",
         "-c:a", "pcm_s24le", v48])
    lv, lm = measure(v48), measure(music)
    m_gain = (lv["I"] + music_db) - lm["I"]
    inputs = ["-i", v48, "-i", music]
    graph = f"[1:a]volume={m_gain:.2f}dB[m];"
    mix_in = "[0:a][m]"
    n = 2
    s_gain = None
    if sfx is not None and sfx.exists():
        ls = measure(sfx)
        if math.isfinite(ls["I"]):
            s_gain = (lv["I"] + sfx_db) - ls["I"]
            inputs += ["-i", sfx]
            graph += f"[2:a]volume={s_gain:.2f}dB[s];"
            mix_in += "[s]"
            n = 3
    graph += f"{mix_in}amix=inputs={n}:normalize=0:duration=first[a]"
    premix = stage / "premix.wav"
    run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex", graph, "-map", "[a]", "-c:a", "pcm_s24le", premix])
    # bring it to the target loudness, then catch peaks with a 4x-oversampled (true-peak-ish) limiter,
    # so the final loudnorm pass only needs a small *linear* correction
    gain = LOUD_I - measure(premix)["I"]
    limited = stage / "limited.wav"
    run(["ffmpeg", "-y", "-v", "error", "-i", premix, "-af",
         f"volume={gain:.2f}dB,aresample=192000,alimiter=limit=0.78:attack=5:release=60:level=false,aresample=48000",
         "-c:a", "pcm_s24le", limited])
    norm = loudnorm(limited, out)
    final = measure(out)
    return {"voice_lufs": lv["I"], "music_lufs_raw": lm["I"], "music_gain_db": round(m_gain, 2),
            "music_below_voice_lu": -music_db, "sfx_gain_db": None if s_gain is None else round(s_gain, 2),
            "loudnorm_type": norm.get("normalization_type"), "final": final}


def _finish(premix: Path, stage: Path, out: Path, target: float) -> dict:
    """Bring a premix to `target` LUFS: gain, a 4x-oversampled limiter for the true peak, then a small
    linear loudnorm correction."""
    gain = target - measure(premix)["I"]
    limited = stage / "limited.wav"
    run(["ffmpeg", "-y", "-v", "error", "-i", premix, "-af",
         f"volume={gain:.2f}dB,aresample=192000,alimiter=limit=0.8:attack=4:release=50:level=false,aresample=48000",
         "-c:a", "pcm_s24le", limited])
    return loudnorm(limited, out, i=target)


def mix_audio_v3(voice: Path, music: Path, sfx: Path | None, out: Path, regions: list, sfx_db: float = -26.0,
                 open_lu: float = MUSIC_OPEN_LU, duck_db: float = MUSIC_DUCK_DB) -> dict:
    """Phase 3 mix: the voice through VOICE_CHAIN; the music `open_lu` LU under the voice in the pauses and
    `duck_db` lower while the voice talks (planned from the word timings, so it dips just before each
    word run); effects a little lower under speech too; then -14 LUFS / -1.5 dBTP."""
    import numpy as np
    import soundfile as sf

    from . import audio
    stage = out.parent
    v48 = stage / "voice48.wav"
    run(["ffmpeg", "-y", "-v", "error", "-i", voice, "-af",
         f"aresample=48000:resampler=soxr,{VOICE_CHAIN},pan=stereo|c0=c0|c1=c0", "-c:a", "pcm_s24le", v48])
    lv = measure(v48)

    def ducked(src: Path, level_lu: float, depth: float, attack: float, release: float, name: str) -> tuple[Path, float]:
        x, sr = sf.read(src, dtype="float32", always_2d=True)
        x = np.asarray(x, dtype=np.float32)
        if x.ndim == 1:
            x = np.repeat(x[:, None], 2, axis=1)
        lx = measure(src)["I"]
        g = 10 ** (((lv["I"] + level_lu) - lx) / 20) if math.isfinite(lx) and math.isfinite(lv["I"]) else 0.0
        env = audio.duck_gain(len(x), sr, regions, depth_db=depth, attack=attack, release=release)
        dst = stage / name
        sf.write(dst, (x * (g * env)[:, None]).astype(np.float32), sr, subtype="PCM_24")
        return dst, 20 * math.log10(g) if g > 0 else float("-inf")

    m_path, m_gain = ducked(music, open_lu, duck_db, 0.07, 0.3, "music_ducked.wav")
    inputs, mix_in, n = ["-i", v48, "-i", m_path], "[0:a][1:a]", 2
    s_gain = None
    if sfx is not None and sfx.exists() and math.isfinite(measure(sfx)["I"]):
        s_path, s_gain = ducked(sfx, sfx_db, SFX_DUCK_DB, 0.03, 0.15, "sfx_ducked.wav")
        inputs += ["-i", s_path]
        mix_in += "[2:a]"
        n = 3
    premix = stage / "premix.wav"
    run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex",
         f"{mix_in}amix=inputs={n}:normalize=0:duration=first[a]", "-map", "[a]", "-c:a", "pcm_s24le", premix])
    norm = _finish(premix, stage, out, LOUD_I_V3)
    final = measure(out)
    return {"voice_lufs": lv["I"], "voice_chain": VOICE_CHAIN, "music_gain_db": round(m_gain, 2),
            "music_open_lu": open_lu, "music_ducked_lu": open_lu - duck_db,
            "sfx_gain_db": None if s_gain is None else round(s_gain, 2),
            "loudnorm_type": norm.get("normalization_type"), "final": final, "target": LOUD_I_V3}


def loudnorm(src: Path, dst: Path, i: float = LOUD_I, tp: float = LOUD_TP, lra: float = LOUD_LRA) -> dict:
    """Two-pass EBU R128 loudness normalisation (linear when possible)."""
    base = f"loudnorm=I={i}:TP={tp}:LRA={lra}"
    p1 = run(["ffmpeg", "-hide_banner", "-nostats", "-i", src, "-af", base + ":print_format=json", "-f", "null", "-"],
             quiet=True)
    m = _loudnorm_json(p1.stderr)
    second = (f"{base}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
              f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true:print_format=json")
    p2 = run(["ffmpeg", "-y", "-hide_banner", "-nostats", "-i", src, "-af", second, "-ar", "48000",
              "-c:a", "pcm_s24le", dst])
    return _loudnorm_json(p2.stderr)


def _esc(path: Path | str) -> str:
    """Escape a path for use inside an ffmpeg filtergraph argument."""
    return str(path).replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'").replace(",", "\\,")


def zoompan_expr(n: int, motion: str) -> str:
    """Slow Ken Burns move over the whole video on the 2x background plate."""
    if motion == "pull":
        z = f"1.13-0.08*on/{n}"
    elif motion == "breathe":
        z = f"1.06+0.045*(1-cos(2*PI*on/{n}))"
    else:  # push
        z = f"1.04+0.08*on/{n}"
    x = f"(iw-iw/zoom)/2*(1+0.55*sin(2*PI*on/{n}*0.5))"
    y = f"(ih-ih/zoom)/2*(1+0.45*cos(2*PI*on/{n}*0.35))"
    return f"zoompan=z='{z}':x='{x}':y='{y}':d={n}:s={W}x{H}:fps={FPS}"


def render_video(frames, bg_png: Path | None, broll: Path | None, ass: Path, audio: Path,
                 out: Path, duration: float, motion: str = "push") -> dict:
    """Compose background (zoompan plate or b-roll) + card frames + captions + audio in one ffmpeg pass."""
    n = int(math.ceil(duration * FPS))
    if broll is not None:
        bg_in = ["-stream_loop", "-1", "-i", broll]
        bg_chain = (f"[0:v]fps={FPS},scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
                    f"eq=brightness=-0.06:saturation=0.8,gblur=sigma=1.5,"
                    "drawbox=x=0:y=0:w=iw:h=ih:color=black@0.45:t=fill,format=rgba[bg];")  # keep cards readable
    else:
        bg_in = ["-i", bg_png]
        bg_chain = f"[0:v]{zoompan_expr(n, motion)},format=rgba[bg];"
    graph = (bg_chain +
             "[bg][1:v]overlay=0:0:format=auto:eof_action=repeat[ov];"
             f"[ov]ass=filename='{_esc(ass)}':fontsdir='{_esc(FONTS)}',"
             f"scale={W}:{H}:force_original_aspect_ratio=decrease:out_color_matrix=bt709:out_range=tv,"
             f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p,setsar=1[v]")
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *bg_in,
           "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{W}x{H}", "-framerate", str(FPS), "-i", "pipe:0",
           "-i", str(audio),
           "-filter_complex", graph, "-map", "[v]", "-map", "2:a",
           "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", str(FPS),
           "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
           "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
           "-t", f"{duration:.3f}", "-movflags", "+faststart", str(out)]
    log.info("$ " + redact(" ".join(c if " " not in c else f"'{c}'" for c in map(str, cmd))) + "  < card frames")
    errlog = out.with_suffix(".ffmpeg.log")
    t0 = time.time()
    with open(errlog, "wb") as ef:
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=ef)
        written = 0
        try:
            for buf in frames:
                proc.stdin.write(buf)  # type: ignore[union-attr]
                written += 1
        except BrokenPipeError:
            pass
        finally:
            try:
                proc.stdin.close()  # type: ignore[union-attr]
            except BrokenPipeError:
                pass
        code = proc.wait()
    elapsed = time.time() - t0
    if code != 0:
        raise CommandError(cmd, code, errlog.read_text(errors="replace")[-3000:])
    log.info(f"  rendered {written} card frames in {elapsed:.1f}s ({written / max(elapsed, 1e-6):.1f} fps)")
    return {"frames": written, "seconds": round(elapsed, 1)}
