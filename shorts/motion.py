"""Motion Engine v2: renders a video's visuals in headless Chrome (motion/engine.html) and encodes them.

The engine draws every frame on canvases (WebGL shader backgrounds, 2.5D objects, 23 scene templates,
transitions, camera moves, kinetic captions). Python sends it a timeline, asks for frames in parallel
pages, encodes each chunk with x264, joins the chunks and adds the mixed audio. Anything that fails
raises, and the pipeline falls back to the Pillow card renderer, so a video is always produced.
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
JS_FILES = ["core.js", "icons.js", "bg.js", "space.js", "scenes.js", "engine.js", "engine.html"]
CHROME_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-accelerated-2d-canvas",
               "--disable-gpu-rasterization", "--disable-background-networking",
               "--disable-component-update", "--disable-sync", "--no-first-run", "--disable-default-apps",
               "--disable-extensions", "--mute-audio", "--hide-scrollbars", "--metrics-recording-only",
               "--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication"]


def enabled() -> bool:
    return os.environ.get("MOTION_ENGINE", "on").lower() not in ("0", "off", "false", "no", "pillow")


def code_digest() -> str:
    """Changes whenever an engine file changes (used in stage cache keys)."""
    h = zlib.crc32(b"motion-v2")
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
def build_timeline(spec, timing: dict, tokens: list[dict], spans: list[tuple[float, float]],
                   cues: list[list[tuple[str, float]]], broll: dict | None = None) -> dict:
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
        "slug": spec.slug, "seed": zlib.crc32(spec.slug.encode()), "duration": float(timing["duration"]), "fps": FPS,
        "theme": dict(style.get("theme", {})), "captions": {"tokens": tokens, "style": caps}, "beats": beats,
        "bgStyle": os.environ.get("MOTION_BG") or None, "transition": os.environ.get("MOTION_TRANSITION") or None,
        "progress": bool(caps.get("progress")),
    }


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
def _encoder(path: Path) -> subprocess.Popen:
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg",
           "-framerate", str(FPS), "-i", "pipe:0",
           "-vf", "scale=in_color_matrix=bt601:in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p",
           "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-maxrate", "7M", "-bufsize", "14M",
           "-pix_fmt", "yuv420p", "-r", str(FPS), "-g", "60",
           "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
           str(path)]
    return subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)


def render(tl: dict, audio: Path, out: Path, wd: Path, caption_times: list[float] | None = None,
           workers: int | None = None, timeout: float = 1500) -> dict:
    """Render the timeline to `out` (h264 + aac). Returns info incl. caption reference frames."""
    from playwright.async_api import async_playwright

    n = int(round(tl["duration"] * FPS))
    workers = max(1, min(workers or int(os.environ.get("MOTION_WORKERS", 0) or (os.cpu_count() or 2)), 6, n))
    wd.mkdir(parents=True, exist_ok=True)
    bounds = [round(k * n / workers) for k in range(workers + 1)]
    chunks = [wd / f"chunk{k:02d}.mp4" for k in range(workers)]
    refs_dir = wd / "caption_refs"
    refs_dir.mkdir(exist_ok=True)

    async def go():
        with _Server() as url:
            tlu = _with_base(tl, url)
            async with async_playwright() as p:
                browser = await _launch(p)
                try:
                    async def worker(k: int):
                        a, b = bounds[k], bounds[k + 1]
                        page, info, errs = await _open(browser, url, tlu)
                        enc = _encoder(chunks[k])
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
                        errs += await page.evaluate("MOTION.errors()")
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
           "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-t", f"{tl['duration']:.3f}",
           "-movflags", "+faststart", str(out)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"joining chunks failed: {r.stderr[-800:]}")
    for c in chunks:
        c.unlink(missing_ok=True)
    st = results[0][3]
    log.info(f"  motion engine: {n} frames in {render_s:.1f}s ({n / max(render_s, 1e-6):.1f} fps, {workers} pages), "
             f"background {info.get('bg')}{'' if info.get('webgl') else ' (2D fallback)'}, "
             f"cuts {', '.join(x for x in info.get('transitions', []) if x)}, "
             f"{sum(len(c) for c in info.get('cuts', []))} re-framings; per frame (page 1): "
             f"bg {st['bg']:.0f} ms, scenes {st['scene']:.0f}, overlays {st['over']:.0f}, captions {st['cap']:.0f}, "
             f"jpeg {st['enc']:.0f}")
    if errors:
        log.warning(f"  motion engine reported {len(errors)} problem(s): {'; '.join(errors)[:600]}")
    return {"frames": n, "seconds": round(render_s, 1), "workers": workers, "errors": errors, "bg": info.get("bg"),
            "webgl": info.get("webgl"), "refs": results[0][2]}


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
