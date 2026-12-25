"""Environment doctor: detect the toolchain, install what is missing, smoke-test every tool.

Order of preference per category (first one that passes its smoke test wins):
  ffmpeg  : system package (apt/dnf/pacman/zypper/apk/brew/choco/winget) -> static build in ./bin
  rclone  : system package -> official release binary in ./bin
  python  : packages from requirements.txt, installed into the active venv
  TTS     : Kokoro-82M (ONNX) -> Piper -> edge-tts
  timing  : faster-whisper -> TTS-native word timings -> proportional
Nothing here prints secrets: rclone is only asked for its version and remote *names*.
"""
from __future__ import annotations

import importlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile
from pathlib import Path

from .util import BIN, FONTS, ROOT, SPECS, WORK, log, run, write_json

FILTERS = ["zoompan", "ass", "overlay", "loudnorm", "ebur128", "alimiter", "amix", "scale", "pad", "aresample"]
ENCODERS = ["libx264", "aac"]
PY_MODULES = {  # import name -> pip requirement (see requirements.txt)
    "PIL": "pillow", "numpy": "numpy", "soundfile": "soundfile", "fontTools": "fonttools",
    "onnx": "onnx", "onnxruntime": "onnxruntime", "kokoro_onnx": "kokoro-onnx",
    "faster_whisper": "faster-whisper", "piper": "piper-tts", "edge_tts": "edge-tts",
}
REQUIRED_PY = ["PIL", "numpy", "soundfile", "fontTools"]
RCLONE_PINNED = "v1.68.2"
SYSTEM_PACKAGES = {  # manager -> (install command, ffmpeg package, rclone package)
    "apt-get": (["apt-get", "install", "-y", "--no-install-recommends"], "ffmpeg", "rclone"),
    "dnf": (["dnf", "install", "-y"], "ffmpeg", "rclone"),
    "yum": (["yum", "install", "-y"], "ffmpeg", "rclone"),
    "pacman": (["pacman", "-S", "--noconfirm", "--needed"], "ffmpeg", "rclone"),
    "zypper": (["zypper", "--non-interactive", "install"], "ffmpeg", "rclone"),
    "apk": (["apk", "add", "--no-cache"], "ffmpeg", "rclone"),
    "brew": (["brew", "install"], "ffmpeg", "rclone"),
    "choco": (["choco", "install", "-y"], "ffmpeg", "rclone"),
    "winget": (["winget", "install", "-e", "--accept-package-agreements", "--accept-source-agreements", "--id"],
               "Gyan.FFmpeg", "Rclone.Rclone"),
}


class Report:
    def __init__(self) -> None:
        self.rows: list[dict] = []

    def add(self, area: str, item: str, ok: bool | None | str, detail: str) -> None:
        mark = ok if isinstance(ok, str) else {True: "ok", False: "FAIL", None: "fallback"}[ok]
        self.rows.append({"area": area, "item": item, "status": mark, "detail": detail})
        (log.info if ok is not False else log.warning)(f"doctor: [{mark}] {area}/{item}: {detail}")

    def table(self) -> str:
        w = [max(len(r[k]) for r in self.rows + [{"area": "area", "item": "item", "status": "status"}])
             for k in ("area", "item", "status")]
        lines = [f"{'area'.ljust(w[0])}  {'item'.ljust(w[1])}  {'status'.ljust(w[2])}  detail"]
        lines.append("-" * (sum(w) + 6 + 40))
        for r in self.rows:
            lines.append(f"{r['area'].ljust(w[0])}  {r['item'].ljust(w[1])}  {r['status'].ljust(w[2])}  {r['detail']}")
        return "\n".join(lines)


# --------------------------------------------------------------------------- system facts
def system_facts() -> dict:
    facts = {"os": platform.system(), "release": platform.release(), "machine": platform.machine(),
             "python": platform.python_version(), "cpus": os.cpu_count(), "venv": sys.prefix != sys.base_prefix}
    osr = Path("/etc/os-release")
    if osr.exists():
        kv = dict(line.split("=", 1) for line in osr.read_text().splitlines() if "=" in line)
        facts["distro"] = kv.get("PRETTY_NAME", "").strip('"')
    gpu = "none detected"
    if shutil.which("nvidia-smi"):
        p = subprocess.run(["nvidia-smi", "-L"], capture_output=True, text=True)
        if p.returncode == 0 and p.stdout.strip():
            gpu = p.stdout.strip().splitlines()[0]
    elif facts["os"] == "Darwin" and facts["machine"] == "arm64":
        gpu = "Apple Silicon (CPU path used; fast enough)"
    facts["gpu"] = gpu
    return facts


def package_manager() -> str | None:
    order = {"Darwin": ["brew"], "Windows": ["choco", "winget"]}.get(
        platform.system(), ["apt-get", "dnf", "yum", "pacman", "zypper", "apk", "brew"])
    return next((m for m in order if shutil.which(m)), None)


def _privileged(cmd: list[str], manager: str) -> list[str] | None:
    """Prefix sudo -n (never prompts) when a system package manager needs root."""
    if manager in ("brew", "choco", "winget") or os.name == "nt" or os.geteuid() == 0:
        return cmd
    if shutil.which("sudo"):
        return ["sudo", "-n", *cmd]
    return None


def install_system(pkg_key: str) -> tuple[bool, str]:
    mgr = package_manager()
    if not mgr:
        return False, "no supported package manager found"
    base, ffmpeg_pkg, rclone_pkg = SYSTEM_PACKAGES[mgr]
    pkg = {"ffmpeg": ffmpeg_pkg, "rclone": rclone_pkg}[pkg_key]
    cmd = _privileged([*base, pkg], mgr)
    if cmd is None:
        return False, f"{mgr} needs root and sudo is unavailable"
    try:
        if mgr == "apt-get":
            upd = _privileged(["apt-get", "update", "-qq"], mgr)
            run(upd, timeout=900, env={"DEBIAN_FRONTEND": "noninteractive"}, check=False)
        run(cmd, timeout=1800, env={"DEBIAN_FRONTEND": "noninteractive", "HOMEBREW_NO_AUTO_UPDATE": "1"})
        return True, f"installed {pkg} with {mgr}"
    except Exception as e:  # noqa: BLE001
        return False, f"{mgr} install {pkg} failed: {str(e).splitlines()[0][:200]}"


def _download(url: str, dest: Path) -> None:
    run(["curl", "-fL", "--retry", "3", "--retry-delay", "3", "-sS", "-o", dest, url], timeout=1800)


def _arch() -> str:
    m = platform.machine().lower()
    return "arm64" if m in ("arm64", "aarch64") else "amd64"


def install_rclone_binary() -> tuple[bool, str]:
    """Official rclone release zip from GitHub into ./bin (no root needed)."""
    osname = {"Linux": "linux", "Darwin": "osx", "Windows": "windows"}.get(platform.system())
    if not osname:
        return False, f"no rclone build for {platform.system()}"
    name = f"rclone-{RCLONE_PINNED}-{osname}-{_arch()}"
    url = f"https://github.com/rclone/rclone/releases/download/{RCLONE_PINNED}/{name}.zip"
    with tempfile.TemporaryDirectory() as td:
        z = Path(td) / "rclone.zip"
        try:
            _download(url, z)
            with zipfile.ZipFile(z) as zf:
                exe = "rclone.exe" if osname == "windows" else "rclone"
                member = f"{name}/{exe}"
                BIN.mkdir(parents=True, exist_ok=True)
                (BIN / exe).write_bytes(zf.read(member))
                (BIN / exe).chmod(0o755)
        except Exception as e:  # noqa: BLE001
            return False, f"rclone binary download failed: {str(e).splitlines()[0][:200]}"
    return True, f"rclone {RCLONE_PINNED} binary in bin/"


def install_ffmpeg_static() -> tuple[bool, str]:
    """GPL static build (libx264 + libass) from BtbN/FFmpeg-Builds into ./bin."""
    target = {("Linux", "amd64"): "linux64", ("Linux", "arm64"): "linuxarm64",
              ("Windows", "amd64"): "win64"}.get((platform.system(), _arch()))
    if not target:
        return False, f"no static ffmpeg build for {platform.system()}/{platform.machine()}"
    ext = "zip" if target == "win64" else "tar.xz"
    url = f"https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-{target}-gpl.{ext}"
    with tempfile.TemporaryDirectory() as td:
        arc = Path(td) / f"ffmpeg.{ext}"
        try:
            _download(url, arc)
            BIN.mkdir(parents=True, exist_ok=True)
            names = ("ffmpeg", "ffprobe", "ffmpeg.exe", "ffprobe.exe")
            if ext == "zip":
                with zipfile.ZipFile(arc) as zf:
                    for m in zf.namelist():
                        if Path(m).name in names and "/bin/" in m:
                            (BIN / Path(m).name).write_bytes(zf.read(m))
            else:
                with tarfile.open(arc) as tf:
                    for m in tf.getmembers():
                        if Path(m.name).name in names and "/bin/" in m.name and m.isfile():
                            src = tf.extractfile(m)
                            if src is not None:
                                (BIN / Path(m.name).name).write_bytes(src.read())
            for n in names:
                if (BIN / n).exists():
                    (BIN / n).chmod(0o755)
        except Exception as e:  # noqa: BLE001
            return False, f"static ffmpeg download failed: {str(e).splitlines()[0][:200]}"
    return True, "static ffmpeg (BtbN GPL build) in bin/"


# --------------------------------------------------------------------------- ffmpeg
def ffmpeg_capabilities() -> tuple[bool, str]:
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        return False, "ffmpeg/ffprobe not on PATH"
    ver = run(["ffmpeg", "-hide_banner", "-version"], quiet=True).stdout.decode().splitlines()[0]
    filt = run(["ffmpeg", "-hide_banner", "-filters"], quiet=True).stdout.decode()
    enc = run(["ffmpeg", "-hide_banner", "-encoders"], quiet=True).stdout.decode()
    have_f = {line.split()[1] for line in filt.splitlines() if len(line.split()) > 2}
    have_e = {line.split()[1] for line in enc.splitlines() if len(line.split()) > 2}
    missing = [f for f in FILTERS if f not in have_f] + [e for e in ENCODERS if e not in have_e]
    if missing:
        return False, f"{ver}; missing {', '.join(missing)}"
    return True, ver


def smoke_ffmpeg() -> tuple[bool, str]:
    """1 s 1080x1920 h264/aac clip with a burned ASS caption, verified by ffprobe and pixel check."""
    font = "Montserrat-ExtraBold.ttf"
    from . import fonts
    fam, bold = fonts.ass_family(font)
    with tempfile.TemporaryDirectory() as td:
        ass = Path(td) / "t.ass"
        ass.write_text(
            "[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\n"
            "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, "
            "Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
            "Alignment, MarginL, MarginR, MarginV, Encoding\n"
            f"Style: S,{fam},120,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,{-1 if bold else 0},0,0,0,100,100,0,0,"
            "1,0,0,5,0,0,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, "
            "Text\nDialogue: 0,0:00:00.00,0:00:01.00,S,,0,0,0,,{\\pos(540,960)}SMOKE TEST\n", encoding="utf-8")
        out = Path(td) / "t.mp4"
        esc = lambda p: str(p).replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")  # noqa: E731
        run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x101820:s=1080x1920:r=30:d=1",
             "-f", "lavfi", "-i", "sine=f=440:d=1:sample_rate=48000",
             "-vf", f"ass=filename='{esc(ass)}':fontsdir='{esc(FONTS)}'", "-c:v", "libx264", "-crf", "18",
             "-preset", "fast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-shortest", out], timeout=120)
        info = json.loads(run(["ffprobe", "-v", "error", "-show_streams", "-of", "json", out], quiet=True).stdout)
        v = next(s for s in info["streams"] if s["codec_type"] == "video")
        a = next(s for s in info["streams"] if s["codec_type"] == "audio")
        frame = run(["ffmpeg", "-v", "error", "-ss", "0.5", "-i", out, "-frames:v", "1", "-vf", "format=gray",
                     "-f", "rawvideo", "-"], quiet=True).stdout
        bright = sum(1 for b in frame[::7] if b > 200)
    ok = (v["codec_name"], v["width"], v["height"], a["codec_name"]) == ("h264", 1080, 1920, "aac") and bright > 50
    return ok, f"h264 {v['width']}x{v['height']} + {a['codec_name']}, caption pixels {'found' if bright > 50 else 'MISSING'}"


# --------------------------------------------------------------------------- python packages
def missing_modules() -> list[str]:
    out = []
    for mod in PY_MODULES:
        try:
            importlib.import_module(mod)
        except Exception:  # noqa: BLE001 - any import failure means "reinstall"
            out.append(mod)
    return out


def pip_install(reqs: list[str]) -> tuple[bool, str]:
    if sys.prefix == sys.base_prefix:
        return False, "not inside a virtualenv (run ./setup.sh, which creates .venv)"
    try:
        run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "-q", *reqs], timeout=3600)
        importlib.invalidate_caches()
        return True, "pip install " + " ".join(reqs)
    except Exception as e:  # noqa: BLE001
        return False, f"pip install failed: {str(e).splitlines()[0][:200]}"


# --------------------------------------------------------------------------- engines
SMOKE_TEXT = "Smoke test. Seventy two divided by eight is nine."


def smoke_tts(rep: Report) -> Path | None:
    """Try every TTS engine; return a wav from the first that works (for the whisper check)."""
    import numpy as np
    import soundfile as sf
    from . import tts
    wav: Path | None = None
    for name in tts.engine_chain("kokoro"):
        t0 = time.time()
        try:
            eng = tts.ENGINES[name]()
            voice = {"kokoro": "af_heart", "piper": "af", "edge-tts": "af"}[name]
            syn = eng.synth(SMOKE_TEXT, voice, 1.0, "en-us")
            dur = len(syn.audio) / syn.sr
            peak = float(np.max(np.abs(syn.audio))) if len(syn.audio) else 0.0
            if dur < 1.0 or peak < 0.01:
                raise RuntimeError(f"implausible audio ({dur:.2f}s, peak {peak:.3f})")
            timing = "word timings" if syn.words else "no word timings"
            rep.add("tts", name, True, f"{dur:.1f}s audio in {time.time() - t0:.1f}s, {timing}")
            if wav is None:
                wav = WORK / "doctor" / f"smoke-{name}.wav"
                wav.parent.mkdir(parents=True, exist_ok=True)
                sf.write(wav, syn.audio, syn.sr)
        except Exception as e:  # noqa: BLE001
            why = f"{type(e).__name__}: {str(e).splitlines()[0][:160]}"
            # a lower-priority engine failing while a better one works is not a problem
            rep.add("tts", name, "unavail" if wav is not None else False, why)
    return wav


def smoke_whisper(rep: Report, wav: Path | None) -> None:
    from . import align
    model = os.environ.get("WHISPER_MODEL", "base.en")
    ok, why = align.whisper_available(model)
    if not ok:
        rep.add("timing", f"faster-whisper ({model})", None,
                f"model unavailable ({why[:120]}); word timing falls back to TTS durations")
        return
    if wav is None:
        rep.add("timing", f"faster-whisper ({model})", True, "model loaded (no TTS audio to test with)")
        return
    try:
        words = align.whisper_words(wav, model)
    except Exception as e:  # noqa: BLE001 - whisper is only a check: TTS durations still time the words
        rep.add("timing", f"faster-whisper ({model})", None,
                f"check failed ({type(e).__name__}: {str(e)[:120]}); word timing from TTS durations")
        return
    _, ratio = align.align_asr(SMOKE_TEXT.split(), words)
    rep.add("timing", f"faster-whisper ({model})", ratio >= 0.6, f"{len(words)} words, {ratio:.0%} match the script")


def smoke_motion(rep: Report) -> None:
    """Motion engine: start headless Chrome, draw one frame, then one frame of every v3 scene (Pillow cards are the fallback)."""
    from . import motion
    ok, why = motion.available()
    if not ok:
        rep.add("visuals", "motion engine", None, f"{why}; videos use the Pillow card renderer")
        return
    tl = {"slug": "doctor", "seed": 1, "duration": 2.0, "fps": 30,
          "theme": {"bg_top": "#0B0F1A", "bg_bottom": "#16203A", "accent": "#5CC8FF", "text": "#FFFFFF", "muted": "#9AA3B5",
                    "font_head": "Montserrat-Black.ttf", "font_body": "Poppins-SemiBold.ttf"},
          "captions": {"tokens": [{"display": "Hello", "start": 0.2, "end": 0.6, "beat": 0, "emphasis": False}],
                       "style": {"font": "Poppins-Black.ttf", "size": 80, "y": 1390}},
          "beats": [{"span": [0, 2.0], "card": {"type": "kinetic", "text": "Motion engine ready", "accent": "ready"}, "cues": []}]}
    try:
        t0 = time.time()
        ev = motion.events(tl, timeout=90)
        rep.add("visuals", "motion engine", True, f"headless Chrome drew a scene ({len(ev)} sound cues) in {time.time() - t0:.1f}s")
    except Exception as e:  # noqa: BLE001 - the Pillow renderer still works
        rep.add("visuals", "motion engine", None, f"unavailable ({type(e).__name__}: {str(e)[:140]}); Pillow cards are used")
        return
    try:                                   # every v3 scene once: 3D, physics, maps, data, tech
        import json
        cards = json.loads((motion.ENGINE / "smoke_v3.json").read_text())["cards"]
        t0 = time.time()
        r = motion.smoke(cards)
        inf, errs = r["info"], r["errors"]
        feats = ", ".join(f"{k} {'on' if inf.get(k) else 'OFF'}" for k in ("webgl", "three", "glTransitions"))
        rep.add("visuals", "motion engine v3", not errs and bool(inf.get("three")) or None,
                f"{len(cards)} new scenes drawn in {time.time() - t0:.1f}s ({feats})" + (f"; errors: {'; '.join(errs)[:200]}" if errs else ""))
    except Exception as e:  # noqa: BLE001
        rep.add("visuals", "motion engine v3", None, f"smoke test failed ({type(e).__name__}: {str(e)[:140]}); classic scenes still work")
    try:                                   # Phase 5: the same cards as 3D set pieces in a world
        from . import variety
        world = variety.pick("doctor", history=[], seed=int(time.time()) // 86400)
        t0 = time.time()
        r = motion.smoke(cards, world=world)
        inf, errs = r["info"], r["errors"]
        w = inf.get("world") or {}
        rep.add("visuals", "world engine v4", bool(w) and not errs or None,
                (f"{len(cards)} 3D set pieces in a {w.get('name')} world ({world['palette']}) in {time.time() - t0:.1f}s" if w else
                 f"no 3D world ({inf.get('worldError', '?')[:120]}); the 2D engine is used") + (f"; errors: {'; '.join(errs)[:200]}" if errs else ""))
    except Exception as e:  # noqa: BLE001
        rep.add("visuals", "world engine v4", None, f"smoke test failed ({type(e).__name__}: {str(e)[:140]}); the 2D engine is used")


def check_fonts(rep: Report) -> None:
    from . import fonts
    needed: set[str] = set()
    for spec in SPECS.glob("*.json"):
        st = json.loads(spec.read_text()).get("style", {})
        needed |= {st.get("theme", {}).get("font_head", ""), st.get("theme", {}).get("font_body", ""),
                   st.get("captions", {}).get("font", "")}
    needed.discard("")
    missing = [n for n in sorted(needed) if not (FONTS / n).exists()]
    for n in sorted(needed - set(missing)):
        fonts.ass_family(n)          # parses the font; raises if it is broken
    rep.add("assets", "fonts", not missing, f"{len(needed) - len(missing)}/{len(needed)} spec fonts present"
            + (f"; missing {missing}" if missing else ""))


def check_brain(rep: Report) -> None:
    """The content brain's files and clock: a problem here is reported, never fatal (it has fallbacks)."""
    try:
        from . import brain
        cal = brain.calendar()
        slots = sum(len(v) for v in cal["week"].values())
        bank = brain.evergreen()
        per = {s: sum(1 for e in bank if e.get("series") == s) for s in brain.SERIES}
        pt = brain.post_time(None, 1)
        ok = slots == 21 and all(per.values())
        rep.add("content", "brain", ok if ok else None,
                f"{slots} weekly slots, evergreen {sum(per.values())} topics ({min(per.values())}+ per series), "
                f"slot 1 today: {brain.series_for(None, 1)} at {pt['ist']} ({pt['et']}); "
                + ("on" if brain.enabled() else "off (BRAIN=off)"))
    except Exception as e:  # noqa: BLE001
        rep.add("content", "brain", None, f"check failed ({type(e).__name__}: {str(e)[:140]}); the batch falls back")


def check_rclone(rep: Report) -> None:
    from . import deliver
    ver = run(["rclone", "version"], quiet=True).stdout.decode().splitlines()[0]
    remotes = run(["rclone", "listremotes"], check=False, quiet=True).stdout.decode().split()
    rep.add("delivery", "rclone", True, f"{ver}; {len(remotes)} remote(s) configured")
    dest = deliver.destination()
    ok, why = deliver.check(dest)
    if ok:
        p = run(["rclone", "lsf", dest.split(":", 1)[0] + ":", "--max-depth", "1", "--dirs-only"],
                check=False, timeout=120, quiet=True)
        ok = p.returncode == 0
        why = "remote reachable and authorised" if ok else "remote configured but not reachable (re-authorise it)"
    rep.add("delivery", "Drive destination", ok if dest else None, f"{dest or 'DRIVE_DEST not set'}: {why}")


# --------------------------------------------------------------------------- main
def doctor(install: bool = True) -> int:
    rep = Report()
    facts = system_facts()
    log.info(f"doctor: system {json.dumps(facts)}")
    rep.add("system", "platform", True, f"{facts.get('distro') or facts['os']} {facts['machine']}, "
            f"{facts['cpus']} CPUs, GPU: {facts['gpu']}")
    py_ok = sys.version_info >= (3, 10)
    rep.add("system", "python", py_ok, f"{facts['python']} ({'venv' if facts['venv'] else 'no venv'})")
    rep.add("system", "package manager", package_manager() is not None, package_manager() or "none found")

    # ffmpeg: system package first, static build second
    ok, detail = ffmpeg_capabilities()
    if not ok and install:
        for attempt in (lambda: install_system("ffmpeg"), install_ffmpeg_static):
            done, how = attempt()
            log.info(f"doctor: ffmpeg install: {how}")
            ok, detail = ffmpeg_capabilities()
            if ok:
                detail += f" ({how})"
                break
    rep.add("ffmpeg", "binary + filters", ok, detail)
    if ok:
        try:
            rep.add("ffmpeg", "smoke encode", *smoke_ffmpeg())
        except Exception as e:  # noqa: BLE001
            rep.add("ffmpeg", "smoke encode", False, f"{type(e).__name__}: {str(e).splitlines()[0][:200]}")

    # rclone: system package first, release binary second
    if not shutil.which("rclone") and install:
        for attempt in (lambda: install_system("rclone"), install_rclone_binary):
            done, how = attempt()
            log.info(f"doctor: rclone install: {how}")
            if shutil.which("rclone"):
                break
    if shutil.which("rclone"):
        check_rclone(rep)
    else:
        rep.add("delivery", "rclone", False, "not installed; uploads will be reported as blocked")

    # python packages
    miss = missing_modules()
    if miss and install:
        req = ROOT / "requirements.txt"
        ok_pip, how = pip_install(["-r", str(req)] if req.exists() else [PY_MODULES[m] for m in miss])
        log.info(f"doctor: {how}")
        if miss := missing_modules():          # retry the stragglers one by one
            for m in list(miss):
                pip_install([PY_MODULES[m]])
            miss = missing_modules()
    for m, reqname in PY_MODULES.items():
        rep.add("python", reqname, m not in miss if m in REQUIRED_PY else (True if m not in miss else None),
                "importable" if m not in miss else "missing" + ("" if m in REQUIRED_PY else " (optional)"))

    check_fonts(rep)
    check_brain(rep)
    wav = smoke_tts(rep) if not set(REQUIRED_PY) & set(miss) else None
    smoke_whisper(rep, wav)
    smoke_motion(rep)

    write_json(WORK / "doctor.json", {"facts": facts, "checks": rep.rows, "at": time.strftime("%Y-%m-%d %H:%M:%S")})
    print("\n" + rep.table() + "\n", flush=True)
    tts_ok = any(r["area"] == "tts" and r["status"] == "ok" for r in rep.rows)
    hard = [r for r in rep.rows if r["status"] == "FAIL" and r["area"] in ("ffmpeg", "assets")
            or (r["area"] == "python" and r["status"] == "FAIL") or (r["item"] == "python" and r["status"] == "FAIL")]
    if hard or not tts_ok:
        log.error("doctor: the pipeline cannot run: " + "; ".join(f"{r['item']}: {r['detail']}" for r in hard)
                  + ("" if tts_ok else "; no TTS engine works"))
        return 1
    log.info("doctor: ready")
    return 0
