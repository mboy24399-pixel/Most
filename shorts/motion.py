"""Motion Engine v3: renders a video's visuals in headless Chrome (motion/engine.html) and encodes them.

The engine draws every frame on canvases: living shader backgrounds, 50 scene templates (real 3D with
three.js, Matter.js physics, particles, whiteboard drawing, maps, data stories, tech mock-ups), 2D and GL
shader transitions, camera moves, bloom/grade/light leaks and kinetic captions. Python sends it a
timeline, has its text audited (readable, inside the frame, clear of Facebook's buttons), picks 60 fps
when the time budget allows, asks for frames in parallel pages, encodes each chunk with x264, joins the
chunks and adds the mixed audio. Anything that fails raises, and the pipeline falls back to the Pillow
card renderer, so a video is always produced.
"""
from __future__ import annotations

import asyncio
import base64
import functools
import http.server
import os
import shutil
import socketserver
import subprocess
import threading
import time
import zlib
from pathlib import Path

from .util import FPS, ROOT, log

ENGINE = ROOT / "motion"
JS_FILES = ["core.js", "icons.js", "bg.js", "space.js", "scenes.js", "scenes_tech.js", "scenes_data.js", "scenes_draw.js",
            "scenes_phys.js", "scenes3d.js", "w3d_core.js", "w3d_lib.js", "w3d_world.js", "w3d_sets.js", "fx.js", "audit.js", "engine.js", "engine.html",
            "lib/three/three.module.js", "lib/three/three.core.js", "lib/matter/matter.min.js", "data/world.json"]
CHROME_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-accelerated-2d-canvas",
               "--disable-gpu-rasterization", "--disable-background-networking",
               "--disable-component-update", "--disable-sync", "--no-first-run", "--disable-default-apps",
               "--disable-extensions", "--mute-audio", "--hide-scrollbars", "--metrics-recording-only",
               "--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication"]


class AuditFailed(RuntimeError):
    """The engine's text audit still found problems after the repair rounds."""

    def __init__(self, issues: list[dict]):
        super().__init__(f"text audit: {len(issues)} problem(s): " + "; ".join(
            f"beat {i['beat'] + 1} {i['type']} {i['kind']} '{i['text']}' ({i['detail']})" for i in issues[:4]))
        self.issues = issues


def target_fps() -> tuple[int, bool]:
    """MOTION_FPS: 60, 30 or auto (default: 60 when the probe says it fits the time budget, else 30)."""
    v = os.environ.get("MOTION_FPS", "auto").strip().lower()
    if v in ("30", "60"):
        return int(v), False
    return 60, True


def enabled() -> bool:
    return os.environ.get("MOTION_ENGINE", "on").lower() not in ("0", "off", "false", "no", "pillow")


def code_digest() -> str:
    """Changes whenever an engine file changes (used in stage cache keys)."""
    h = zlib.crc32(b"motion-v3")
    for f in JS_FILES:
        p = ENGINE / f
        if p.exists():
            h = zlib.crc32(p.read_bytes(), h)
    h = zlib.crc32(Path(__file__).read_bytes(), h)
    return f"{h:08x}"


def available() -> tuple[bool, str]:
    if not enabled():
        return False, "MOTION_ENGINE is off"
    try:
        import playwright  # noqa: F401
    except ImportError:
        return False, "python package 'playwright' is not installed"
    missing = [f for f in JS_FILES if not (ENGINE / f).exists()]
    if missing:
        return False, f"engine files missing: {missing}"
    return True, "ok"


# --------------------------------------------------------------------------- local web server
class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a) -> None:  # noqa: D401 - silence per-request logs
        pass


class _Server:
    """Serves the repo root on 127.0.0.1 so fonts, engine files and b-roll frames share one origin."""

    def __enter__(self) -> str:
        handler = functools.partial(_Quiet, directory=str(ROOT))
        self.httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        return f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def __exit__(self, *a) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


async def _launch(p):
    errors = []
    for kw in ({"channel": "chrome"}, {}, {"executable_path": shutil.which("chromium") or shutil.which("chromium-browser")
                                         or shutil.which("google-chrome")}):
        if "executable_path" in kw and not kw["executable_path"]:
            continue
        try:
            return await p.chromium.launch(args=CHROME_ARGS, **kw)
        except Exception as e:  # noqa: BLE001 - try the next browser
            errors.append(f"{kw or 'bundled chromium'}: {str(e).splitlines()[0][:160]}")
    raise RuntimeError("no headless Chrome could start: " + " | ".join(errors))


async def _open(browser, url: str, tl: dict):
    page = await browser.new_page(viewport={"width": 360, "height": 640})
    errs: list[str] = []
    page.on("pageerror", lambda e: errs.append(str(e)[:300]))
    await page.goto(f"{url}/motion/engine.html")
    info = await page.evaluate("tl => MOTION.init(tl)", tl)
    if not info or not info.get("ok"):
        raise RuntimeError(f"engine init failed: {info} {errs}")
    return page, info, errs


# --------------------------------------------------------------------------- timeline
SERIES_MOTIFS = {"ai myth vs fact": ("MYTH vs FACT", "stamp"), "how it works in 30s": ("HOW IT WORKS", "gear"),
                 "scam alert": ("SCAM ALERT", "alarm"), "tech you use daily": ("TECH YOU USE DAILY", "phone"),
                 "ai news explained": ("AI NEWS EXPLAINED", "ticker")}


def _series_badge(series: str) -> dict | None:
    """The intro badge of a signature series (None for videos outside the series)."""
    m = SERIES_MOTIFS.get(str(series or "").strip().lower())
    return {"name": m[0], "motif": m[1]} if m else None


def build_timeline(spec, timing: dict, tokens: list[dict], spans: list[tuple[float, float]],
                   cues: list[list[tuple[str, float]]], broll: dict | None = None, grid: dict | None = None,
                   dense: bool = False, holds: list | None = None, world: dict | None = None) -> dict:
    style = spec.style
    caps = dict(style.get("captions", {}))
    beats = []
    for i, b in enumerate(spec.beats):
        beat = {"span": [round(spans[i][0], 3), round(spans[i][1], 3)], "card": b.card,
                "cues": [[w, float(t)] for w, t in cues[i]]}
        if broll and i in broll:
            beat["broll"] = broll[i]
        beats.append(beat)
    return {
        "slug": spec.slug, "seed": zlib.crc32(spec.slug.encode()), "duration": float(timing["duration"]),
        "fps": target_fps()[0], "fpsAuto": target_fps()[1], "look": dict(style.get("look", {})),
        "glTransitions": os.environ.get("MOTION_GL", "on").lower() not in ("0", "off", "no"),
        "looks": os.environ.get("MOTION_LOOKS", "on").lower() not in ("0", "off", "no"),
        "series": _series_badge(spec.raw.get("series", "")),
        "theme": dict(style.get("theme", {})), "captions": {"tokens": tokens, "style": caps}, "beats": beats,
        "bgStyle": os.environ.get("MOTION_BG") or None, "transition": os.environ.get("MOTION_TRANSITION") or None,
        "progress": bool(caps.get("progress")),
        # Phase 3: the music's beat grid (eighth notes), so re-framings and jolts land on the beat too
        "grid": {"eighth": grid["eighth"], "phase": grid["phase"], "bpm": grid["bpm"]} if grid else None,
        "dense": bool(dense),
        "holds": [[round(float(a), 2), round(float(z), 2)] for a, z in (holds or [])],
        # Phase 5: the video's 3D world (None: the 2D engine)
        "world": dict(world) if world else None,
    }


def synthetic_timeline(spec, world: dict | None = None) -> dict:
    """A timeline with made-up voice timing (2.7 words a second), for benchmarks and test sheets."""
    from .spec import norm
    t, words, beats = 0.12, [], []
    for bi, b in enumerate(spec.beats):
        b0 = t
        for w in b.tts_text.split():
            words.append({"word": w, "start": round(t, 3), "end": round(t + 0.3, 3), "beat": bi})
            t += 0.37
        beats.append({"start": b0, "end": t})
        t += 0.18
    dur = round(t + 0.7, 3)
    tokens, k = [], 0
    for b in spec.beats:
        for tk in b.tokens:
            span = words[k:k + len(tk.spoken)]
            k += len(tk.spoken)
            tokens.append({"display": tk.display, "start": span[0]["start"], "end": span[-1]["end"], "beat": tk.beat,
                           "emphasis": tk.emphasis})
    starts = [0.0] + [max(0.0, bb["start"] - 0.12) for bb in beats[1:]]
    spans = list(zip(starts, starts[1:] + [dur]))
    cues = [[(norm(w["word"]), round(w["start"] - spans[i][0], 3)) for w in words if w["beat"] == i] for i in range(len(spans))]
    return build_timeline(spec, {"duration": dur, "beats": beats, "words": words}, tokens, spans, cues, world=world)


def _with_base(tl: dict, url: str) -> dict:
    out = dict(tl)
    out["fontBase"] = f"{url}/assets/fonts"
    out["beats"] = [dict(b) for b in tl["beats"]]
    for b in out["beats"]:
        if b.get("broll"):
            b["broll"] = {**b["broll"], "base": f"{url}/{b['broll']['path']}"}
    return out


def events(tl: dict, timeout: float = 120) -> list[dict]:
    """Sound cues (cuts, entrances, counters, typing...) in the order the engine will show them."""
    from playwright.async_api import async_playwright

    async def go():
        with _Server() as url:
            async with async_playwright() as p:
                browser = await _launch(p)
                try:
                    page, _, errs = await _open(browser, url, _with_base(tl, url))
                    ev = await page.evaluate("MOTION.events()")
                    return ev
                finally:
                    await browser.close()
    return asyncio.run(asyncio.wait_for(go(), timeout))


# --------------------------------------------------------------------------- render
def _rate(fps: int, duration: float) -> str:
    """x264 peak bitrate: 9 Mb/s at 60 fps (7 at 30), lowered for long videos so the file stays under
    ~44 MB (Telegram's limit is 50 MB; the QA gate's 48)."""
    cap = 9000 if fps > 30 else 7000
    fit = int(44e6 * 8 / max(1.0, duration) / 1000) - 200          # kb/s, leaving room for the audio
    return f"{max(3500, min(cap, fit))}k"


def _encoder(path: Path, fps: int = FPS, duration: float = 30.0) -> subprocess.Popen:
    rate = _rate(fps, duration)
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg",
           "-framerate", str(fps), "-i", "pipe:0",
           "-vf", "scale=in_color_matrix=bt601:in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p",
           "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-maxrate", rate, "-bufsize", "18M",
           "-pix_fmt", "yuv420p", "-r", str(fps), "-g", str(2 * fps),
           "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
           str(path)]
    return subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)


def render(tl: dict, audio: Path, out: Path, wd: Path, caption_times: list[float] | None = None,
           workers: int | None = None, timeout: float | None = None) -> dict:
    """Render the timeline to `out` (h264 + aac). Returns info incl. caption reference frames.

    With fpsAuto, a few frames are timed first: 60 fps is kept only when the whole render is expected to
    fit MOTION_BUDGET_S (default 300 s, inside the 6-minute budget per video); otherwise 30 fps."""
    from playwright.async_api import async_playwright

    timeout = timeout or float(os.environ.get("MOTION_RENDER_TIMEOUT", "1200"))
    budget = float(os.environ.get("MOTION_BUDGET_S", "300"))
    fps0 = int(tl.get("fps") or FPS)
    n0 = int(round(tl["duration"] * fps0))
    workers = max(1, min(workers or int(os.environ.get("MOTION_WORKERS", 0) or (os.cpu_count() or 2)), 6, n0))
    wd.mkdir(parents=True, exist_ok=True)
    chunks = [wd / f"chunk{k:02d}.mp4" for k in range(workers)]
    refs_dir = wd / "caption_refs"
    refs_dir.mkdir(exist_ok=True)
    plan: dict = {"fps": fps0, "estimate": None}

    async def go():
        with _Server() as url:
            tlu = _with_base(tl, url)
            async with async_playwright() as p:
                browser = await _launch(p)
                try:
                    opened = await asyncio.gather(*(_open(browser, url, tlu) for _ in range(workers)))
                    pages = [o[0] for o in opened]
                    if tl.get("fpsAuto") and fps0 > 30:
                        async def probe(k: int, page) -> float:
                            """Steady-state cost: three short runs of consecutive frames, first frame of each untimed."""
                            a, b = round(k * n0 / workers), round((k + 1) * n0 / workers)
                            spent, cnt = 0.0, 0
                            for f in (0.15, 0.5, 0.85):
                                s0 = min(b - 6, a + int((b - a) * f))
                                await page.evaluate("i => MOTION.frame(i)", s0)
                                t0 = time.time()
                                for i in range(s0 + 1, s0 + 5):
                                    await page.evaluate("i => MOTION.frame(i)", i)
                                spent, cnt = spent + time.time() - t0, cnt + 4
                            return spent / max(1, cnt)
                        per = await asyncio.gather(*(probe(k, pg) for k, pg in enumerate(pages)))
                        plan["estimate"] = round(max(per) * (n0 / workers) * 1.12 + 10, 1)
                        if plan["estimate"] > budget:
                            plan["fps"] = 30
                            await asyncio.gather(*(pg.evaluate("f => MOTION.setFps(f)", 30) for pg in pages))
                    fps = plan["fps"]
                    n = int(round(tl["duration"] * fps))
                    bounds = [round(k * n / workers) for k in range(workers + 1)]
                    plan["frames"] = n

                    async def worker(k: int):
                        page, info, errs = opened[k]
                        a, b = bounds[k], bounds[k + 1]
                        enc = _encoder(chunks[k], fps, float(tl["duration"]))
                        try:
                            for i in range(a, b):
                                data = await page.evaluate("i => MOTION.frame(i)", i)
                                buf = base64.b64decode(data.split(",", 1)[1])
                                await asyncio.to_thread(enc.stdin.write, buf)  # type: ignore[union-attr]
                        finally:
                            enc.stdin.close()  # type: ignore[union-attr]
                            code = await asyncio.to_thread(enc.wait)
                        if code != 0:
                            raise RuntimeError(f"x264 chunk {k} failed: {enc.stderr.read().decode(errors='replace')[-800:]}")  # type: ignore[union-attr]
                        refs = []
                        if k == 0 and caption_times:
                            for j, t in enumerate(caption_times):
                                data = await page.evaluate("t => MOTION.captionRef(t)", t)
                                p_ = refs_dir / f"ref{j:02d}.jpg"
                                p_.write_bytes(base64.b64decode(data.split(",", 1)[1]))
                                refs.append((t, str(p_)))
                        errs = list(errs) + await page.evaluate("MOTION.errors()")
                        stats = await page.evaluate("MOTION.stats()")
                        await page.close()
                        return info, errs, refs, stats
                    return await asyncio.gather(*(worker(k) for k in range(workers)))
                finally:
                    await browser.close()

    t0 = time.time()
    results = asyncio.run(asyncio.wait_for(go(), timeout))
    render_s = time.time() - t0
    info = results[0][0]
    errors = sorted({e for r in results for e in r[1]})
    lst = wd / "chunks.txt"
    lst.write_text("".join(f"file '{c.name}'\n" for c in chunks))
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(lst),
           "-i", str(audio), "-map", "0:v", "-map", "1:a", "-c:v", "copy",
           "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", "-t", f"{tl['duration']:.3f}",
           "-movflags", "+faststart", str(out)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"joining chunks failed: {r.stderr[-800:]}")
    for c in chunks:
        c.unlink(missing_ok=True)
    st = results[0][3]
    n = plan["frames"]
    wi = info.get("world") or {}
    log.info(f"  {'world engine v4 (' + wi.get('name', '?') + ' / ' + wi.get('palette', '?') + ')' if wi else 'motion engine v3'}: "
             f"{n} frames at {plan['fps']} fps in {render_s:.1f}s ({n / max(render_s, 1e-6):.1f} fps, "
             f"{workers} pages{', estimate ' + str(plan['estimate']) + 's' if plan['estimate'] else ''}), "
             f"background {info.get('bg')}{'' if info.get('webgl') else ' (2D fallback)'}, "
             f"cuts {', '.join(x for x in info.get('transitions', []) if x)}, "
             f"{sum(len(c) for c in info.get('cuts', []))} re-framings, 3D {'on' if info.get('three') else 'off'}; "
             f"per frame (page 1): bg {st['bg']:.0f} ms, scenes {st['scene']:.0f}, overlays {st['over']:.0f}, "
             f"captions {st['cap']:.0f}, jpeg {st['enc']:.0f}")
    if errors:
        log.warning(f"  motion engine reported {len(errors)} problem(s): {'; '.join(errors)[:600]}")
    return {"frames": n, "fps": plan["fps"], "estimate_s": plan["estimate"], "seconds": round(render_s, 1), "workers": workers,
            "interrupts": info.get("interrupts", []), "world": info.get("world"), "world_error": info.get("worldError", ""),
            "errors": errors, "bg": info.get("bg"), "webgl": info.get("webgl"), "three": info.get("three"),
            "transitions": [x for x in info.get("transitions", []) if x], "refs": results[0][2]}


def audit(tl: dict, timeout: float = 240) -> list[dict]:
    """The engine's text audit on two frames per beat; returns the problems (empty when all is readable)."""
    from playwright.async_api import async_playwright

    from . import qa

    async def go():
        with _Server() as url:
            async with async_playwright() as p:
                browser = await _launch(p)
                try:
                    page, _, _ = await _open(browser, url, _with_base(tl, url))
                    times, final = qa.audit_times([tuple(b["span"]) for b in tl["beats"]])
                    rep = await page.evaluate("ts => MOTION.audit(ts)", times)
                    return qa.text_issues(rep, final)
                finally:
                    await browser.close()
    return asyncio.run(asyncio.wait_for(go(), timeout))


def smoke(cards: list[dict], timeout: float = 240, world: dict | None = None) -> dict:
    """Draw one frame of each card (1.2 s beats) in headless Chrome; reports engine errors and features.
    With `world`, the cards play as 3D set pieces in that world (Phase 5)."""
    from playwright.async_api import async_playwright
    beats = [{"span": [round(1.2 * i, 2), round(1.2 * (i + 1), 2)], "card": c, "cues": []} for i, c in enumerate(cards)]
    tl = {"slug": "doctor-v3", "seed": 3, "duration": round(1.2 * len(cards), 2), "fps": 30,
          "theme": {"bg_top": "#031419", "bg_bottom": "#08303A", "accent": "#2FE6E6", "text": "#ECFEFF", "muted": "#8FB8BE",
                    "font_head": "Anton-Regular.ttf", "font_body": "Poppins-SemiBold.ttf"},
          "captions": {"tokens": [], "style": {"font": "Poppins-Black.ttf", "size": 80, "y": 1390}}, "beats": beats,
          "world": world}

    async def go():
        with _Server() as url:
            async with async_playwright() as p:
                browser = await _launch(p)
                try:
                    page, info, errs = await _open(browser, url, _with_base(tl, url))
                    for b in beats:
                        await page.evaluate("i => MOTION.frame(i)", int((b["span"][0] + 0.9) * 30))
                    return {"info": info, "errors": list(errs) + await page.evaluate("MOTION.errors()"),
                            "stats": await page.evaluate("MOTION.stats()")}
                finally:
                    await browser.close()
    return asyncio.run(asyncio.wait_for(go(), timeout))


def _plain_card(card: dict) -> dict:
    """The most robust card for a beat: a title with the card's main words."""
    for k in ("headline", "text", "word", "value", "label", "title", "question", "query", "core", "screen", "app"):
        v = card.get(k)
        if isinstance(v, str) and v.strip():
            words = v.strip().split()
            return {"type": "title", "kicker": "", "headline": "\n".join(" ".join(words[i:i + 2]) for i in range(0, min(len(words), 6), 2)).upper(),
                    "sub": "", "strike": ""}
    return {"type": "title", "kicker": "", "headline": "", "sub": "", "strike": ""}


def ensure_readable(tl: dict, rounds: int = 2) -> tuple[dict, list[str]]:
    """Audit the timeline's text; a beat with problems gets a simpler card (round 1: the nearest classic
    card, round 2: a plain title), then the audit runs again. Raises AuditFailed if problems remain."""
    from .visuals import pillow_card
    notes: list[str] = []
    for rnd in range(rounds + 1):
        issues = audit(tl)
        if not issues:
            return tl, notes
        if rnd == rounds:
            raise AuditFailed(issues)
        tl = {**tl, "beats": [dict(b) for b in tl["beats"]]}
        for k in sorted({i["beat"] for i in issues}):
            card = tl["beats"][k]["card"] or {}
            why = "; ".join(sorted({f"{i['kind']} '{i['text']}'" for i in issues if i["beat"] == k}))[:160]
            new = pillow_card(card) if rnd == 0 else _plain_card(card)
            if rnd == 0 and new.get("type") == card.get("type"):
                new = _plain_card(card)
            tl["beats"][k]["card"] = new
            notes.append(f"text audit: beat {k + 1} {card.get('type')} -> {new.get('type')} ({why})")
            log.warning(f"  {notes[-1]}")
    return tl, notes


def bench(tl: dict, frames: int = 90, pages: tuple[int, ...] = (1, 2, 4)) -> list[dict]:
    """Frames per second for a few page counts (no encoding), with the engine's per-phase timing."""
    from playwright.async_api import async_playwright
    out = []

    async def go():
        with _Server() as url:
            tlu = _with_base(tl, url)
            async with async_playwright() as p:
                browser = await _launch(p)
                try:
                    for k in pages:
                        pgs = [await _open(browser, url, tlu) for _ in range(k)]
                        t0 = time.time()

                        async def run(page, a):
                            for i in range(a, frames, k):
                                await page.evaluate("i => MOTION.frame(i)", i)
                        await asyncio.gather(*(run(pg[0], a) for a, pg in enumerate(pgs)))
                        dt = time.time() - t0
                        st = await pgs[0][0].evaluate("MOTION.stats()")
                        out.append({"pages": k, "fps": round(frames / dt, 1), **{x: round(v, 1) for x, v in st.items()}})
                        for pg in pgs:
                            await pg[0].close()
                finally:
                    await browser.close()
    asyncio.run(go())
    return out
