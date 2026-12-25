"""Phase 5 variety engine: every video gets its own 3D world, and no two recent videos look alike.

For each video it picks a world (studio, neon city, space, circuit board, clay, night city, data ocean,
sky islands, crystal cave, void, tunnel, desk), a colour palette, a material finish, a camera language,
how the camera moves between set pieces, how things enter, the path the set pieces stand on, the 3D
headline font and the device the remaining scenes play on. A small history (state/variety.json, committed
by the daily workflow) keeps a world from coming back within 5 videos, a palette within 8, and the same
world + palette pair within 40. The choice is made once per video and stored with its work files, so
retries and cached stages see the same world. WORLD=off goes back to the 2D engine.
"""
from __future__ import annotations

import json
import os
import random
import time
import zlib
from pathlib import Path

from .util import ROOT, log

STATE = ROOT / "state" / "variety.json"
KEEP = 60                                   # history entries kept

# worlds and the palettes that suit them (light palettes only where the world is bright)
WORLDS: dict[str, list[str]] = {
    "studio": ["electric", "royal", "slate", "rose", "gold", "mint", "dusk", "aurora", "ember"],
    "neon": ["cyber", "electric", "sunset", "matrix", "dusk", "rose"],
    "space": ["royal", "electric", "aurora", "dusk", "slate", "ocean"],
    "circuit": ["matrix", "mint", "electric", "cyber", "gold", "forest"],
    "clay": ["candy", "peach", "arctic", "paper"],
    "city": ["sunset", "dusk", "noir", "ember", "slate", "gold"],
    "ocean": ["ocean", "mint", "aurora", "electric", "royal"],
    "sky": ["arctic", "peach", "candy", "dusk"],
    "crystal": ["royal", "aurora", "rose", "cyber", "ocean"],
    "void": ["noir", "lava", "electric", "forest", "slate", "royal", "rose"],
    "tunnel": ["cyber", "electric", "lava", "matrix", "ember"],
    "desk": ["paper", "peach", "arctic", "candy"],
}
FINISHES = ["gloss", "clay", "metal", "toon", "glass"]
FINISH_FOR = {"clay": ["clay", "toon", "gloss"], "sky": ["clay", "toon", "gloss"], "desk": ["gloss", "clay", "toon"]}
CAMERAS = ["glide", "orbit", "crane", "handheld", "snap", "dutch"]
ANGLES = ["whip", "whip", "hard"]
CUTS = ["mixed", "mixed", "flights", "shader"]
ENTRANCES = ["fly", "pop", "rise", "drop", "spin"]
PATHS = ["line", "zigzag", "arc", "wave", "stairs"]
FONTS = ["Montserrat-Black", "Anton-Regular", "ArchivoBlack-Regular", "Poppins-Black"]
BODIES = ["Poppins-SemiBold", "Montserrat-Bold", "Poppins-Bold"]
SCREENS = ["phone", "holo", "kiosk"]
FLIES = ["fly", "swoop", "barrel", "dive", "zip"]


def enabled() -> bool:
    return os.environ.get("WORLD", "on").strip().lower() not in ("0", "off", "false", "no", "2d")


def forced() -> str:
    """WORLD=<name> (e.g. neon) puts every video in that world: for trying a look, never needed daily."""
    v = os.environ.get("WORLD", "").strip().lower()
    return v if v in WORLDS else ""


def load_history() -> list[dict]:
    try:
        data = json.loads(STATE.read_text())
        return [h for h in data.get("recent", []) if isinstance(h, dict)][-KEEP:]
    except (OSError, ValueError):
        return []


def _save_history(hist: list[dict]) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps({"recent": hist[-KEEP:]}, indent=1))
    tmp.replace(STATE)


def _fresh(options: list[str], recent: list[str], avoid: int, rnd: random.Random) -> str:
    """A random option not used in the last `avoid` picks (the least recently used one if all were)."""
    banned = set(recent[-avoid:]) if avoid else set()
    free = [o for o in options if o not in banned]
    if free:
        return rnd.choice(free)
    last = {o: max(i for i, r in enumerate(recent) if r == o) for o in options if o in recent}
    return min(options, key=lambda o: last.get(o, -1))


def pick(slug: str, series: str = "", history: list[dict] | None = None, seed: int | None = None) -> dict:
    """The look of one video: a fresh world, palette and style that recent videos did not use."""
    hist = load_history() if history is None else history
    rnd = random.Random(seed if seed is not None else zlib.crc32(f"{slug}:{len(hist)}".encode()))
    col = lambda k: [str(h.get(k, "")) for h in hist]       # noqa: E731
    world = _fresh(list(WORLDS), col("world"), 5, rnd)
    pairs = {(h.get("world"), h.get("palette")) for h in hist[-40:]}
    pals = [p for p in WORLDS[world] if (world, p) not in pairs] or WORLDS[world]
    palette = _fresh(pals, col("palette"), 8, rnd)
    cfg = {
        "name": world, "palette": palette,
        "finish": _fresh(FINISH_FOR.get(world, FINISHES), col("finish"), 1, rnd),
        "camera": _fresh(CAMERAS, col("camera"), 2, rnd),
        "angle": rnd.choice(ANGLES),
        "cuts": _fresh(CUTS, col("cuts"), 1, rnd),
        "flies": rnd.sample(FLIES, k=rnd.choice([3, 4, 5])),
        "entrance": _fresh(ENTRANCES, col("entrance"), 2, rnd),
        "path": _fresh(PATHS, col("path"), 2, rnd),
        "font": _fresh(FONTS, col("font"), 1, rnd),
        "body": rnd.choice(BODIES),
        "screen": _fresh(SCREENS, col("screen"), 1, rnd),
        "fov": rnd.choice([36, 38, 40, 42, 44]),
    }
    if "flights" == cfg["cuts"] and "fly" not in cfg["flies"]:
        cfg["flies"].append("fly")
    return cfg


def for_video(slug: str, wd: Path, series: str = "") -> dict | None:
    """The video's world, chosen once and kept in its work folder (so retries keep the same look)."""
    if not enabled():
        return None
    f = wd / "world.json"
    try:
        cfg = json.loads(f.read_text())
        if isinstance(cfg, dict) and cfg.get("name"):
            return cfg
    except (OSError, ValueError):
        pass
    cfg = pick(slug, series)
    if forced() and cfg["name"] != forced():
        cfg["name"] = forced()
        cfg["palette"] = random.Random(zlib.crc32(slug.encode())).choice(WORLDS[cfg["name"]])
        if cfg["name"] in FINISH_FOR and cfg["finish"] not in FINISH_FOR[cfg["name"]]:
            cfg["finish"] = FINISH_FOR[cfg["name"]][0]
    wd.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(cfg, indent=1))
    log.info(f"[{slug}] 3D world: {cfg['name']} / {cfg['palette']} / {cfg['finish']} finish, {cfg['camera']} camera, "
             f"{cfg['entrance']} entrances, {cfg['path']} path, {cfg['font']}")
    return cfg


def record(slug: str, cfg: dict, opening: str = "", types: list[str] | None = None) -> None:
    """Remember a delivered video's look (called when it passed QA)."""
    if not cfg:
        return
    hist = [h for h in load_history() if h.get("slug") != slug]
    hist.append({"slug": slug, "date": time.strftime("%Y-%m-%d"), "opening": opening, "types": list(types or [])[:14],
                 **{k: cfg.get(k) for k in ("name", "palette", "finish", "camera", "cuts", "entrance", "path", "font", "screen")},
                 "world": cfg.get("name")})
    try:
        _save_history(hist)
    except OSError as e:
        log.warning(f"variety: could not save the history ({e})")


def recent_cards(n: int = 6) -> tuple[list[str], dict[str, int]]:
    """Opening card types of the last n videos, and how often each card type was used in them."""
    hist = load_history()[-n:]
    opens = [h.get("opening", "") for h in hist if h.get("opening")]
    counts: dict[str, int] = {}
    for h in hist:
        for t in h.get("types", []):
            counts[t] = counts.get(t, 0) + 1
    return opens, counts


def writer_hint() -> str:
    """A line for the script writer: open differently from recent videos and favour unused scenes."""
    opens, counts = recent_cards()
    if not opens and not counts:
        return ""
    parts = []
    if opens:
        parts.append("Recent videos opened with these beat 1 cards: " + ", ".join(opens[-4:]) +
                     ". Open this one with a different card type.")
    worn = [t for t, c in sorted(counts.items(), key=lambda kv: -kv[1]) if c >= 3][:6]
    if worn:
        parts.append("Recent videos used these cards a lot: " + ", ".join(worn) + ". Prefer other card types.")
    return " ".join(parts)
