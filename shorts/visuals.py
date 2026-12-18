"""Animated text/number cards drawn with Pillow, plus the background plate.

The renderer produces transparent 1080x1920 RGBA frames (cards only). The
background plate is a separate high-resolution still that ffmpeg moves with
zoompan; captions are burned on top by libass. Elements animate in on cue,
i.e. when the voice says the word they illustrate.
"""
from __future__ import annotations

import math
from functools import lru_cache
from typing import Callable, Iterator

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from . import fonts
from .spec import norm
from .util import FPS, H, W

SAFE = 80
CW = W - 2 * SAFE           # content width
TOP, BOTTOM = 330, 1200     # card content band (captions live below)
MID = (TOP + BOTTOM) // 2


# --------------------------------------------------------------------------- colour & easing
def rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def rgba(h: str, a: float = 1.0) -> tuple[int, int, int, int]:
    return (*rgb(h), int(round(255 * max(0.0, min(1.0, a)))))


def clamp01(x: float) -> float:
    return 0.0 if x < 0 else 1.0 if x > 1 else x


def ease_out(p: float) -> float:
    return 1 - (1 - clamp01(p)) ** 3


def ease_in_out(p: float) -> float:
    p = clamp01(p)
    return 4 * p ** 3 if p < 0.5 else 1 - (-2 * p + 2) ** 3 / 2


def ease_back(p: float, s: float = 1.7) -> float:
    p = clamp01(p) - 1
    return 1 + (s + 1) * p ** 3 + s * p ** 2


def wavelength_rgb(nm: float) -> tuple[int, int, int]:
    """Approximate visible-spectrum colour for a wavelength (380-750 nm)."""
    if nm < 440:
        r, g, b = -(nm - 440) / 60, 0.0, 1.0
    elif nm < 490:
        r, g, b = 0.0, (nm - 440) / 50, 1.0
    elif nm < 510:
        r, g, b = 0.0, 1.0, -(nm - 510) / 20
    elif nm < 580:
        r, g, b = (nm - 510) / 70, 1.0, 0.0
    elif nm < 645:
        r, g, b = 1.0, -(nm - 645) / 65, 0.0
    else:
        r, g, b = 1.0, 0.0, 0.0
    f = 0.3 + 0.7 * (nm - 380) / 40 if nm < 420 else 0.3 + 0.7 * (750 - nm) / 70 if nm > 680 else 1.0
    return tuple(int(255 * (max(0.0, c) * f) ** 0.8) for c in (r, g, b))  # type: ignore[return-value]


# --------------------------------------------------------------------------- sprites
class Sprite:
    """An RGBA image plus the ink box of its content (for precise placement)."""

    def __init__(self, img: Image.Image, box: tuple[float, float, float, float]):
        self.img, self.box = img, box

    @property
    def w(self) -> float:
        return self.box[2] - self.box[0]

    @property
    def h(self) -> float:
        return self.box[3] - self.box[1]


@lru_cache(maxsize=512)
def text_sprite(text: str, font: str, size: int, color: str, shadow: float = 0.55,
                glow: str = "", tracking: float = 0.0) -> Sprite:
    size = int(size)
    rs = fonts.runs(font, text)
    pfs = [(fonts.pil(f, size), chunk) for f, chunk in rs]
    asc, desc = fonts.pil(font, size).getmetrics()
    width = 0.0
    x0, y0, x1, y1 = 1e9, 1e9, -1e9, -1e9
    for pf, chunk in pfs:
        for ch in (chunk if tracking else [chunk]):
            bb = pf.getbbox(ch, anchor="ls")
            x0, y0 = min(x0, width + bb[0]), min(y0, bb[1])
            x1, y1 = max(x1, width + bb[2]), max(y1, bb[3])
            width += pf.getlength(ch) + (tracking * size if tracking else 0)
    pad = int(size * 0.35) + 24
    cw, ch_ = int(x1 - min(0, x0)) + 2 * pad, int(asc + desc) + 2 * pad
    base_x, base_y = pad - min(0, x0), pad + asc
    layer = Image.new("RGBA", (cw, ch_), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x = base_x
    for pf, chunk in pfs:
        for c in (chunk if tracking else [chunk]):
            d.text((x, base_y), c, font=pf, fill=rgba(color), anchor="ls")
            x += pf.getlength(c) + (tracking * size if tracking else 0)
    out = Image.new("RGBA", layer.size, (0, 0, 0, 0))
    alpha = layer.getchannel("A")
    if shadow:
        sh = Image.new("RGBA", layer.size, (0, 0, 0, 0))
        sh.putalpha(alpha.filter(ImageFilter.GaussianBlur(max(4, size * 0.07))).point(lambda a: int(a * shadow)))
        out = _offset(sh, 0, int(max(3, size * 0.04)))
    if glow:
        g = Image.new("RGBA", layer.size, rgba(glow, 1.0))
        g.putalpha(alpha.filter(ImageFilter.GaussianBlur(max(6, size * 0.12))).point(lambda a: int(a * 0.55)))
        out = Image.alpha_composite(out, g)
    out = Image.alpha_composite(out, layer)
    box = (base_x + x0, base_y + y0, base_x + x1, base_y + y1)
    return Sprite(out, box)


def _offset(img: Image.Image, dx: int, dy: int) -> Image.Image:
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    out.paste(img, (dx, dy))
    return out


def supersample(w: int, h: int, draw: Callable[[ImageDraw.ImageDraw, float], None], k: int = 3) -> Image.Image:
    """Draw at k-times resolution and downsample: anti-aliased shapes."""
    big = Image.new("RGBA", (max(1, int(w * k)), max(1, int(h * k))), (0, 0, 0, 0))
    draw(ImageDraw.Draw(big), k)
    return big.resize((max(1, int(w)), max(1, int(h))), Image.LANCZOS)


@lru_cache(maxsize=256)
def rounded(w: int, h: int, r: int, fill: tuple, outline: tuple | None = None, width: int = 0) -> Image.Image:
    def go(d: ImageDraw.ImageDraw, k: float) -> None:
        d.rounded_rectangle((0, 0, w * k - 1, h * k - 1), radius=r * k, fill=fill,
                            outline=outline, width=int(width * k) if outline else 0)
    return supersample(w, h, go)


@lru_cache(maxsize=64)
def check_icon(size: int, color: tuple, good: bool) -> Image.Image:
    def go(d: ImageDraw.ImageDraw, k: float) -> None:
        s = size * k
        d.ellipse((0, 0, s - 1, s - 1), fill=color)
        lw = max(2, int(s * 0.12))
        ink = (12, 14, 20, 255)
        if good:
            d.line([(s * 0.27, s * 0.53), (s * 0.44, s * 0.69), (s * 0.74, s * 0.34)], fill=ink, width=lw, joint="curve")
        else:
            d.line([(s * 0.32, s * 0.32), (s * 0.68, s * 0.68)], fill=ink, width=lw)
            d.line([(s * 0.68, s * 0.32), (s * 0.32, s * 0.68)], fill=ink, width=lw)
    return supersample(size, size, go)


@lru_cache(maxsize=32)
def soft_glow(diam: int, color: tuple, blur: int) -> Image.Image:
    """A blurred disc with enough padding that the blur is never clipped."""
    pad = blur * 3
    size = diam + 2 * pad
    img = Image.new("RGBA", (size, size), (*color[:3], 0))
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).ellipse((pad, pad, pad + diam, pad + diam), fill=color[3])
    img.putalpha(m.filter(ImageFilter.GaussianBlur(blur)))
    return img


def line_layer(box: tuple[int, int, int, int], draw: Callable[[ImageDraw.ImageDraw, Callable], None]) -> Image.Image:
    """Anti-aliased lines/polygons inside `box`; draw(d, P) where P maps canvas coords to layer coords."""
    x0, y0, x1, y1 = box
    k = 2
    layer = Image.new("RGBA", ((x1 - x0) * k, (y1 - y0) * k))
    draw(ImageDraw.Draw(layer), lambda x, y: ((x - x0) * k, (y - y0) * k))
    return layer.resize((x1 - x0, y1 - y0), Image.LANCZOS)


def blit(canvas: Image.Image, img: Image.Image, x: float, y: float, alpha: float = 1.0) -> None:
    """Alpha-composite img with its top-left at (x, y), clipped to the canvas."""
    if alpha <= 0.003:
        return
    if alpha < 0.999:
        a = np.asarray(img.getchannel("A"), dtype=np.float32) * alpha
        img = img.copy()
        img.putalpha(Image.fromarray(a.astype(np.uint8)))
    xi, yi = int(round(x)), int(round(y))
    sx0, sy0 = max(0, -xi), max(0, -yi)
    sx1, sy1 = min(img.width, canvas.width - xi), min(img.height, canvas.height - yi)
    if sx1 <= sx0 or sy1 <= sy0:
        return
    canvas.alpha_composite(img, dest=(xi + sx0, yi + sy0), source=(sx0, sy0, sx1, sy1))


def place(canvas: Image.Image, sp: Sprite, x: float, y: float, anchor: str = "mm",
          alpha: float = 1.0, scale: float = 1.0, dy: float = 0.0) -> None:
    """Place a sprite so its ink box anchor (l/m/r, t/m/b) lands on (x, y)."""
    img, (bx0, by0, bx1, by1) = sp.img, sp.box
    if abs(scale - 1.0) > 0.002:
        nw, nh = max(1, int(img.width * scale)), max(1, int(img.height * scale))
        img = img.resize((nw, nh), Image.BICUBIC)
        bx0, by0, bx1, by1 = bx0 * scale, by0 * scale, bx1 * scale, by1 * scale
    ax = {"l": bx0, "m": (bx0 + bx1) / 2, "r": bx1}[anchor[0]]
    ay = {"t": by0, "m": (by0 + by1) / 2, "b": by1}[anchor[1]]
    blit(canvas, img, x - ax, y - ay + dy, alpha)


def fit(font: str, text: str, max_w: float, max_size: int, min_size: int = 20) -> int:
    size = max_size
    while size > min_size and fonts.text_width(font, size, text) > max_w:
        size = int(size * 0.95)
    return size


def wrap(font: str, size: int, text: str, max_w: float) -> list[str]:
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if cur and fonts.text_width(font, size, trial) > max_w:
            lines.append(cur)
            cur = w
        else:
            cur = trial
    if cur:
        lines.append(cur)
    return lines


# --------------------------------------------------------------------------- card context
class Ctx:
    def __init__(self, theme: dict, card: dict, dur: float, cues: list[tuple[str, float]], first: bool, broll: bool):
        self.theme, self.card, self.dur, self.cues, self.first, self.broll = theme, card, dur, cues, first, broll
        self.t = 0.0
        self.end = 0.0
        self.canvas: Image.Image = Image.new("RGBA", (W, H))

    # fonts/colours
    @property
    def head(self) -> str:
        return self.theme["font_head"]

    @property
    def body(self) -> str:
        return self.theme["font_body"]

    @property
    def accent(self) -> str:
        return self.theme["accent"]

    @property
    def text(self) -> str:
        return self.theme.get("text", "#FFFFFF")

    @property
    def muted(self) -> str:
        return self.theme.get("muted", "#9AA3B5")

    def upper(self, s: str) -> str:
        return s.upper() if self.theme.get("upper_head", True) else s

    def cue(self, word: str | None, default: float) -> float:
        """Local time at which `word` is spoken in this beat (minus a small lead)."""
        if word:
            want = [norm(x) for x in str(word).split()]
            for i, (w, t) in enumerate(self.cues):
                if [c[0] for c in self.cues[i:i + len(want)]] == want:
                    return max(0.0, t - 0.08)
        return default

    def p(self, start: float, dur: float) -> float:
        """Linear progress of an animation, recording when the card stops moving."""
        self.end = max(self.end, start + dur)
        t = self.t + (0.7 if self.first else 0.0)   # the hook card is already readable at frame 0
        return clamp01((t - start) / dur) if dur > 0 else float(t >= start)

    def enter(self, sp: Sprite, x: float, y: float, start: float, anchor: str = "mm",
              kind: str = "up", dur: float = 0.42, ghost: float = 0.0) -> None:
        """Animate a sprite in at `start`. With ghost>0 it waits, dimmed, and lights up in place."""
        q = self.p(start, dur)
        if q <= 0:
            if ghost > 0:
                place(self.canvas, sp, x, y, anchor, alpha=ghost)
            return
        if ghost > 0:
            place(self.canvas, sp, x, y, anchor, alpha=ghost + (1 - ghost) * min(1.0, q * 1.8),
                  scale=1 + 0.07 * math.sin(math.pi * q))
        elif kind == "pop":
            place(self.canvas, sp, x, y, anchor, alpha=min(1.0, q * 2.2), scale=0.78 + 0.22 * ease_back(q))
        elif kind == "fade":
            place(self.canvas, sp, x, y, anchor, alpha=ease_out(q))
        else:
            e = ease_out(q)
            place(self.canvas, sp, x, y, anchor, alpha=e, dy=(1 - e) * 54)

    def panel(self, x: float, y: float, w: int, h: int, start: float, accent_border: bool = False,
              fill: str | None = None, alpha: float | None = None) -> None:
        style = self.theme.get("panel", "glass")
        if style == "none" and not fill:
            return
        q = ease_out(self.p(start, 0.4))
        if q <= 0:
            return
        r = int(self.theme.get("radius", 36))
        if fill:
            img = rounded(w, h, r, rgba(fill, 1.0))
        else:
            base = self.theme.get("panel_color", "#FFFFFF")
            a = alpha if alpha is not None else float(self.theme.get("panel_alpha", 0.06))
            border = rgba(self.accent, 0.55) if accent_border else rgba("#FFFFFF", 0.10)
            img = rounded(w, h, r, rgba(base, a), border, 3 if accent_border else 2)
            if style == "stripe":
                img = img.copy()
                stripe = rounded(10, h - 2 * r, 5, rgba(self.accent, 0.95))
                img.alpha_composite(stripe, dest=(0, r))
        blit(self.canvas, img, x, y + (1 - q) * 40, q)


# --------------------------------------------------------------------------- cards
def card_title(c: Ctx, d: dict) -> None:
    items: list[tuple[str, Sprite, float]] = []   # (kind, sprite, gap-after)
    if d.get("kicker"):
        sp = text_sprite(c.upper(d["kicker"]), c.body, 44, c.accent, 0.4, tracking=0.12)
        items.append(("kicker", sp, 46))
    if d.get("big"):
        size = fit(c.head, d["big"], CW, int(d.get("big_size", 470)))
        items.append(("big", text_sprite(d["big"], c.head, size, c.accent, 0.5, glow=c.accent if c.theme.get("glow", True) else ""), 40))
    if d.get("headline"):
        lines = [c.upper(x) for x in str(d["headline"]).split("\n")]
        size = min(fit(c.head, ln, CW, int(d.get("size", 150))) for ln in lines)
        for ln in lines:
            items.append(("head", text_sprite(ln, c.head, size, c.text, 0.55), size * 0.26))
        items[-1] = (items[-1][0], items[-1][1], max(48.0, size * 0.34))
    if d.get("strike"):
        sp = text_sprite(d["strike"], c.body, fit(c.body, d["strike"], CW - 40, 62), c.muted, 0.4)
        items.append(("strike", sp, 40))
    if d.get("sub"):
        lines = wrap(c.body, 50, d["sub"], CW - 40)
        for ln in lines:
            items.append(("sub", text_sprite(ln, c.body, 50, c.muted, 0.4), 14))
    total = sum(sp.h + gap for _, sp, gap in items) - (items[-1][2] if items else 0)
    y = MID - total / 2
    t = 0.0
    for kind, sp, gap in items:
        cy = y + sp.h / 2
        if kind == "big":
            c.enter(sp, W / 2, cy, t, kind="pop", dur=0.5)
        elif kind == "strike":
            st = c.cue(d.get("strike_cue"), t + 0.35)
            c.enter(sp, W / 2, cy, t, kind="fade")
            q = ease_in_out(c.p(st, 0.45))
            if q > 0:
                x0 = W / 2 - sp.w / 2 - 14
                line = rounded(max(2, int((sp.w + 28) * q)), 10, 5, rgba(c.accent))
                blit(c.canvas, line, x0, cy - 5)
        else:
            c.enter(sp, W / 2, cy, t)
        y += sp.h + gap
        t += 0.12


def card_equation(c: Ctx, d: dict) -> None:
    parts = d["parts"]
    gap = 34
    max_size = int(d.get("size", 190))

    def row_size(row: list[dict]) -> int:
        size = max_size
        while size > 60:
            ws = [fonts.text_width(c.head, size, c.upper(p["text"])) for p in row]
            if sum(ws) + gap * (len(row) - 1) <= CW:
                break
            size = int(size * 0.94)
        return size

    rows = [parts]
    if row_size(parts) < 150:     # too small on one line: break before the "=" sign
        k = next((i for i, p in enumerate(parts) if p["text"].strip() in ("=", "≈")), None)
        if k:
            rows = [parts[:k], parts[k:]]
    size = min(row_size(r) for r in rows)
    labels = any(p.get("label") for p in parts)
    row_h = size * 1.1 + (64 if labels else 0)
    block = row_h * len(rows)
    top = MID - block / 2 - (50 if d.get("note") else 0) + (30 if d.get("kicker") else 0)
    if d.get("kicker"):
        sp = text_sprite(c.upper(d["kicker"]), c.body, 46, c.accent, 0.4, tracking=0.1)
        c.enter(sp, W / 2, top - 70, 0.0)
    last, idx = 0.0, 0
    for ri, row in enumerate(rows):
        widths = [fonts.text_width(c.head, size, c.upper(p["text"])) for p in row]
        x = W / 2 - (sum(widths) + gap * (len(row) - 1)) / 2
        cy = top + ri * row_h + size * 0.55
        for p, wd in zip(row, widths):
            start = c.cue(p.get("cue"), 0.1 + 0.26 * idx)
            idx += 1
            last = max(last, start)
            col = c.accent if p.get("accent") else c.text
            sp = text_sprite(c.upper(p["text"]), c.head, size, col, 0.5, glow=c.accent if p.get("accent") else "")
            g = 0.2 if p.get("cue") else 0.0
            c.enter(sp, x + wd / 2, cy, start, kind="pop", ghost=g)
            if p.get("label"):
                lab = text_sprite(c.upper(p["label"]), c.body, 36, c.muted, 0.3, tracking=0.06)
                c.enter(lab, x + wd / 2, cy + size * 0.42 + 26, start + 0.1, anchor="mt", ghost=g)
            x += wd + gap
    if d.get("note"):
        y = top + block + 40
        for ln in wrap(c.body, 46, d["note"], CW - 60):
            sp = text_sprite(ln, c.body, 46, c.muted, 0.35)
            c.enter(sp, W / 2, y, c.cue(d.get("note_cue"), last + 0.4), anchor="mt")
            y += 62


def _count(value_text: str, q: float) -> str:
    """Count-up rendering of strings like '$10K', '36 yrs', '5.9×', '~38×'."""
    import re
    m = re.search(r"\d+(?:\.\d+)?", value_text)
    if not m or q >= 1:
        return value_text
    num = float(m.group(0))
    dec = len(m.group(0).split(".")[1]) if "." in m.group(0) else 0
    cur = num * ease_out(q)
    return value_text[:m.start()] + (f"{cur:.{dec}f}" if dec else str(int(round(cur)))) + value_text[m.end():]


def card_bars(c: Ctx, d: dict) -> None:
    items = d["items"]
    n = len(items)
    title_h = 0
    if d.get("title"):
        size = fit(c.head, c.upper(d["title"]), CW, int(d.get("title_size", 84)))
        sp = text_sprite(c.upper(d["title"]), c.head, size, c.text, 0.5)
        title_h = sp.h + 70
    row_h = min(170, int((BOTTOM - TOP - title_h - 40) / max(1, n)))
    total = title_h + row_h * n
    y = MID - total / 2
    if d.get("title"):
        c.enter(sp, W / 2, y + sp.h / 2, 0.0)
        y += title_h
    vmax = max(float(it["value"]) for it in items) * 1.0
    label_w = max(fonts.text_width(c.head, 64, c.upper(it["label"])) for it in items) + 30
    track_x = SAFE + label_w
    track_w = CW - label_w
    bar_h = int(row_h * 0.46)
    for i, it in enumerate(items):
        intro = 0.1 + 0.12 * i
        start = c.cue(it.get("cue"), 0.25 + 0.35 * i)
        hl = d.get("highlight") == i or it.get("highlight")
        col = it.get("color") or (c.accent if hl else c.text)
        cy = y + row_h * i + row_h / 2
        lab = text_sprite(c.upper(it["label"]), c.head, 64, col if hl or it.get("color") else c.text, 0.4)
        c.enter(lab, SAFE, cy, intro, anchor="lm")
        qt = c.p(intro, 0.4)
        if qt > 0:
            blit(c.canvas, rounded(int(track_w), bar_h, bar_h // 2, rgba("#FFFFFF", 0.08)), track_x, cy - bar_h / 2,
                 ease_out(qt))
        q = c.p(start + 0.05, 0.8)
        if q > 0:
            frac = float(it["value"]) / vmax
            wd = max(bar_h, int(track_w * frac * ease_out(q)))
            alpha = 1.0 if (hl or it.get("color")) else 0.82
            blit(c.canvas, rounded(wd, bar_h, bar_h // 2, rgba(col, alpha)), track_x, cy - bar_h / 2, min(1.0, q * 4))
            disp = _count(it.get("display", str(it["value"])), q)
            vs = text_sprite(disp, c.body, 50, c.text if not hl else c.accent, 0.5)
            if wd > vs.w + 60:
                place(c.canvas, text_sprite(disp, c.body, 50, c.theme.get("bg_top", "#000000"), 0.0),
                      track_x + wd - 26, cy, "rm", alpha=min(1.0, q * 4))
            else:
                place(c.canvas, vs, track_x + wd + 22, cy, "lm", alpha=min(1.0, q * 4))
    if d.get("note"):
        sp = text_sprite(d["note"], c.body, 44, c.muted, 0.35)
        c.enter(sp, W / 2, y + row_h * n + 40, c.cue(d.get("note_cue"), 0.25 + 0.35 * n + 0.4), anchor="mt")


def card_stat(c: Ctx, d: dict, inverted: bool = False) -> None:
    ink = c.theme.get("bg_top", "#000000") if inverted else c.text
    acc = c.theme.get("bg_top", "#000000") if inverted else c.accent
    mut = c.theme.get("bg_top", "#000000") if inverted else c.muted
    items: list[tuple[str, Sprite, float]] = []
    if d.get("kicker"):
        items.append(("kicker", text_sprite(c.upper(d["kicker"]), c.body, 46, acc, 0.0 if inverted else 0.4, tracking=0.12), 40))
    vsize = fit(c.head, d["value"], CW - 80, int(d.get("size", 300)))
    items.append(("value", text_sprite(d["value"], c.head, vsize, ink if inverted else c.accent, 0.0 if inverted else 0.5,
                                       glow="" if inverted else c.accent), 36))
    if d.get("label"):
        for ln in wrap(c.head, int(d.get("label_size", 70)), c.upper(d["label"]), CW - 80):
            items.append(("label", text_sprite(ln, c.head, int(d.get("label_size", 70)), ink, 0.0 if inverted else 0.5),
                          int(d.get("label_size", 70)) * 0.22))
        items[-1] = (items[-1][0], items[-1][1], 40)
    if d.get("sub"):
        for ln in wrap(c.body, 48, d["sub"], CW - 100):
            items.append(("sub", text_sprite(ln, c.body, 48, mut, 0.0 if inverted else 0.35), 12))
    total = sum(sp.h + g for _, sp, g in items) - items[-1][2]
    if inverted or d.get("panel"):
        ph = int(total + 150)
        c.panel(SAFE, MID - ph / 2, CW, ph, 0.0, fill=c.accent if inverted else None)
        if inverted:
            tri = supersample(70, 62, lambda dr, k: dr.polygon([(35 * k, 0), (70 * k, 62 * k), (0, 62 * k)],
                                                                fill=rgba(c.theme.get("bg_top", "#000000"))))
            q = ease_out(c.p(0.2, 0.3))
            blit(c.canvas, tri, SAFE + 40, MID - ph / 2 + 36, q)
            mark = text_sprite("!", c.head, 44, c.accent, 0.0)
            place(c.canvas, mark, SAFE + 75, MID - ph / 2 + 78, "mm", alpha=q)
    y = MID - total / 2
    t = 0.1
    for kind, sp, gap in items:
        cy = y + sp.h / 2
        if kind == "value":
            start = c.cue(d.get("cue"), t)
            if d.get("count"):
                q = c.p(start, 1.1)
                if q > 0:
                    cur = _count(d["value"], q)
                    spv = text_sprite(cur, c.head, vsize, ink if inverted else c.accent, 0.0 if inverted else 0.5,
                                      glow="" if inverted else c.accent)
                    place(c.canvas, spv, W / 2, cy, "mm", alpha=min(1.0, q * 3), scale=0.9 + 0.1 * ease_out(q))
            else:
                c.enter(sp, W / 2, cy, start, kind="pop", ghost=0.2 if d.get("cue") else 0.0)
            t = (start if not d.get("cue") else t) + 0.25
        else:
            c.enter(sp, W / 2, cy, t)
            t += 0.12
        y += sp.h + gap


def card_alert(c: Ctx, d: dict) -> None:
    card_stat(c, d, inverted=True)


def card_compare(c: Ctx, d: dict) -> None:
    colw = (CW - 30) // 2
    cols = [("left", SAFE), ("right", SAFE + colw + 30)]
    rows_n = max(len(d[k].get("rows", [])) for k, _ in cols)
    ph = 170 + rows_n * 150
    top = MID - ph / 2 - (60 if d.get("verdict") else 0)
    for ci, (key, x) in enumerate(cols):
        col = d[key]
        winner = d.get("winner") == key
        c.panel(x, top, colw, ph, 0.05 * ci, accent_border=winner)
        tcol = col.get("color") or (c.accent if winner else c.text)
        tsz = fit(c.head, c.upper(col["title"]), colw - 60, 76)
        c.enter(text_sprite(c.upper(col["title"]), c.head, tsz, tcol, 0.45), x + colw / 2, top + 90, 0.1 + 0.05 * ci)
        for ri, row in enumerate(col.get("rows", [])):
            start = c.cue(row.get("cue"), 0.35 + 0.3 * ri + 0.12 * ci)
            ry = top + 190 + ri * 150
            icon = check_icon(56, rgba(c.accent if row.get("good") else "#8A8F99"), bool(row.get("good")))
            q = c.p(start, 0.35)
            if q > 0:
                blit(c.canvas, icon.resize((int(56 * (0.6 + 0.4 * ease_back(q))),) * 2, Image.BICUBIC),
                     x + 28 + 28 * (1 - (0.6 + 0.4 * ease_back(q))), ry, min(1, q * 2))
            lines = wrap(c.body, 38, row["text"], colw - 120)
            for li, ln in enumerate(lines[:2]):
                c.enter(text_sprite(ln, c.body, 38, c.text, 0.35), x + 100, ry + 28 + (li - (len(lines[:2]) - 1) / 2) * 46,
                        start + 0.05, anchor="lm")
    if d.get("verdict"):
        sp = text_sprite(c.upper(d["verdict"]), c.head, fit(c.head, c.upper(d["verdict"]), CW, 84), c.accent, 0.5,
                         glow=c.accent)
        c.enter(sp, W / 2, top + ph + 95, c.cue(d.get("verdict_cue"), 0.35 + 0.3 * rows_n + 0.4), kind="pop")


def card_list(c: Ctx, d: dict) -> None:
    items = d["items"]
    tsz = 0
    if d.get("title"):
        tsz = fit(c.head, c.upper(d["title"]), CW, int(d.get("title_size", 86)))
    size = int(d.get("size", 66))
    blocks = []
    for it in items:
        lines = wrap(c.body, size, it["text"], CW - 150)
        blocks.append(lines)
    row_hs = [max(140, len(b) * size * 1.2 + 56) for b in blocks]
    foot_h = 150 if d.get("footer") else 0
    total = (tsz * 1.3 + 50 if tsz else 0) + sum(row_hs) + foot_h
    y = MID - total / 2
    if tsz:
        sp = text_sprite(c.upper(d["title"]), c.head, tsz, c.text, 0.5)
        c.enter(sp, W / 2, y + sp.h / 2, 0.0)
        y += tsz * 1.3 + 50
    for i, (it, lines, rh) in enumerate(zip(items, blocks, row_hs)):
        start = c.cue(it.get("cue"), 0.25 + 0.35 * i)
        cy = y + rh / 2
        q = c.p(start, 0.4)
        if q > 0:
            badge = rounded(92, 92, 46, rgba(c.accent, 1.0)) if not it.get("strike") else rounded(92, 92, 46, rgba("#FFFFFF", 0.14))
            blit(c.canvas, badge, SAFE, cy - 46 + (1 - ease_out(q)) * 30, ease_out(q))
            num = text_sprite(str(it.get("badge", i + 1)), c.head, 48,
                              c.theme.get("bg_top", "#000000") if not it.get("strike") else c.muted, 0.0)
            place(c.canvas, num, SAFE + 46, cy + (1 - ease_out(q)) * 30, "mm", alpha=ease_out(q))
        for li, ln in enumerate(lines):
            ly = cy + (li - (len(lines) - 1) / 2) * size * 1.2
            col = c.muted if it.get("strike") else c.text
            sp = text_sprite(ln, c.body, size, col, 0.45)
            c.enter(sp, SAFE + 130, ly, start + 0.05, anchor="lm", ghost=0.22 if it.get("cue") else 0.0)
            if it.get("strike"):
                qs = ease_in_out(c.p(c.cue(it.get("strike_cue"), start + 0.45), 0.35))
                if qs > 0:
                    blit(c.canvas, rounded(max(2, int((sp.w + 16) * qs)), 9, 4, rgba(c.accent)), SAFE + 122, ly - 4)
        y += rh
    if d.get("footer"):
        sp = text_sprite(c.upper(d["footer"]), c.head, fit(c.head, c.upper(d["footer"]), CW, 76), c.accent, 0.5, glow=c.accent)
        c.enter(sp, W / 2, y + 80, c.cue(d.get("footer_cue"), 0.25 + 0.35 * len(items) + 0.5), kind="pop")


def _arrow(w: int, h: int, color: tuple) -> Image.Image:
    def go(d: ImageDraw.ImageDraw, k: float) -> None:
        lw = h * 0.22 * k
        d.line([(0, h * k / 2), (w * k - h * k * 0.45, h * k / 2)], fill=color, width=int(lw))
        d.polygon([(w * k, h * k / 2), (w * k - h * k * 0.6, 0), (w * k - h * k * 0.6, h * k)], fill=color)
    return supersample(w, h, go)


def card_pairs(c: Ctx, d: dict) -> None:
    items = d["items"]
    tsz = fit(c.head, c.upper(d["title"]), CW, 84) if d.get("title") else 0
    row_h = 230
    total = (tsz * 1.3 + 40 if tsz else 0) + row_h * len(items)
    y = MID - total / 2
    if tsz:
        sp = text_sprite(c.upper(d["title"]), c.head, tsz, c.text, 0.5)
        c.enter(sp, W / 2, y + sp.h / 2, 0.0)
        y += tsz * 1.3 + 40
    for i, it in enumerate(items):
        start = c.cue(it.get("cue"), 0.25 + 0.6 * i)
        top = y + i * row_h
        c.panel(SAFE, top, CW, row_h - 30, start)
        fs = fit(c.body, it["from"], CW - 80, 52)
        frm = text_sprite(it["from"], c.body, fs, c.muted, 0.3)
        c.enter(frm, SAFE + 40, top + 58, start + 0.05, anchor="lm")
        qs = ease_in_out(c.p(start + 0.35, 0.3))
        if qs > 0:
            blit(c.canvas, rounded(max(2, int((frm.w + 12) * qs)), 6, 3, rgba(c.muted)), SAFE + 34, top + 55)
        q = c.p(c.cue(it.get("to_cue"), start + 0.45), 0.4)
        if q > 0:
            blit(c.canvas, _arrow(64, 40, rgba(c.accent)), SAFE + 40 - (1 - ease_out(q)) * 20, top + 120, ease_out(q))
        ts_ = fit(c.head, c.upper(it["to"]), CW - 190, 64)
        to = text_sprite(c.upper(it["to"]), c.head, ts_, c.text, 0.45)
        c.enter(to, SAFE + 128, top + 140, c.cue(it.get("to_cue"), start + 0.45), anchor="lm")


def _ring(size: int, stroke: int, frac: float, color: tuple, track: tuple) -> Image.Image:
    def go(d: ImageDraw.ImageDraw, k: float) -> None:
        s = size * k
        d.ellipse((stroke * k / 2, stroke * k / 2, s - stroke * k / 2, s - stroke * k / 2), outline=track, width=int(stroke * k))
        if frac > 0.002:
            d.arc((stroke * k / 2, stroke * k / 2, s - stroke * k / 2, s - stroke * k / 2), -90, -90 + 360 * frac,
                  fill=color, width=int(stroke * k))
            for ang in (-90, -90 + 360 * frac):   # round caps
                a = math.radians(ang)
                r = (s - stroke * k) / 2
                cx, cy = s / 2 + r * math.cos(a), s / 2 + r * math.sin(a)
                d.ellipse((cx - stroke * k / 2, cy - stroke * k / 2, cx + stroke * k / 2, cy + stroke * k / 2), fill=color)
    return supersample(size, size, go, k=2)


def card_ring(c: Ctx, d: dict) -> None:
    size = int(d.get("ring", 560))
    cy = MID + (30 if d.get("kicker") else 0) - (40 if d.get("label") else 0)
    if d.get("kicker"):
        sp = text_sprite(c.upper(d["kicker"]), c.body, 46, c.accent, 0.4, tracking=0.12)
        c.enter(sp, W / 2, cy - size / 2 - 70, 0.0)
    q = c.p(0.05, 1.3)
    if q > 0:
        ring = _ring(size, 34, float(d.get("sweep", 1.0)) * ease_in_out(q), rgba(c.accent), rgba("#FFFFFF", 0.10))
        blit(c.canvas, ring, W / 2 - size / 2, cy - size / 2, min(1.0, q * 4))
    vs = fit(c.head, d["value"], size - 140, int(d.get("size", 190)))
    c.enter(text_sprite(d["value"], c.head, vs, c.text, 0.5), W / 2, cy, 0.15, kind="pop")
    if d.get("label"):
        for i, ln in enumerate(wrap(c.head, 64, c.upper(d["label"]), CW)):
            c.enter(text_sprite(ln, c.head, 64, c.text, 0.45), W / 2, cy + size / 2 + 80 + i * 78,
                    c.cue(d.get("label_cue"), 0.45))
    if d.get("sub"):
        c.enter(text_sprite(d["sub"], c.body, 42, c.muted, 0.35), W / 2, cy + size / 2 + 80 + 100,
                c.cue(d.get("sub_cue"), 0.6))


@lru_cache(maxsize=8)
def _spectrum_bar(w: int, h: int) -> Image.Image:
    cols = np.array([wavelength_rgb(380 + (750 - 380) * x / (w - 1)) for x in range(w)], dtype=np.uint8)
    arr = np.repeat(cols[None, :, :], h, axis=0)
    img = Image.fromarray(arr, "RGB").convert("RGBA")
    mask = rounded(w, h, h // 2, (255, 255, 255, 255)).getchannel("A")
    img.putalpha(mask)
    return img


def card_spectrum(c: Ctx, d: dict) -> None:
    bw, bh = CW, 150
    by = MID - bh / 2 + 20
    if d.get("title"):
        tsz = fit(c.head, c.upper(d["title"]), CW, 100)
        c.enter(text_sprite(c.upper(d["title"]), c.head, tsz, c.text, 0.5), W / 2, by - 170, 0.0)
    q1 = c.p(0.1, 0.35)
    white = rounded(bw, bh, bh // 2, rgba("#FFFFFF", 0.96))
    spec = _spectrum_bar(bw, bh)
    split = c.cue(d.get("split_cue"), 0.9)
    q2 = ease_in_out(c.p(split, 0.9))
    if q1 > 0:
        blit(c.canvas, white, SAFE, by, ease_out(q1) * (1 - q2))
        if q2 > 0:
            blit(c.canvas, spec, SAFE, by, q2)
    ticks = [(380, "380"), (450, "450"), (550, "550"), (650, "650"), (750, "750 nm")]
    for i, (nm, lab) in enumerate(ticks):
        x = SAFE + bw * (nm - 380) / 370
        sp = text_sprite(lab, c.body, 36, c.muted, 0.3)
        anchor = "lt" if i == 0 else "rt" if i == len(ticks) - 1 else "mt"
        c.enter(sp, x, by + bh + 24, split + 0.5 + 0.05 * i, anchor=anchor)
    for i, mk in enumerate(d.get("markers", [])):
        st = c.cue(mk.get("cue"), split + 0.9 + 0.3 * i)
        x = SAFE + bw * (float(mk["nm"]) - 380) / 370
        q = ease_out(c.p(st, 0.35))
        if q > 0:
            tri = supersample(44, 30, lambda dr, k: dr.polygon([(0, 0), (44 * k, 0), (22 * k, 30 * k)], fill=(255, 255, 255, 255)))
            blit(c.canvas, tri, x - 22, by - 44 - (1 - q) * 20, q)
            sp = text_sprite(c.upper(mk["label"]), c.head, 52, mk.get("color", c.text), 0.4)
            place(c.canvas, sp, x, by - 70 - (1 - q) * 20, "mb", alpha=q)
    if d.get("sub"):
        for i, ln in enumerate(wrap(c.body, 46, d["sub"], CW - 40)):
            c.enter(text_sprite(ln, c.body, 46, c.text, 0.4), W / 2, by + bh + 130 + i * 60, c.cue(d.get("sub_cue"), split + 0.6))


def card_scatter(c: Ctx, d: dict) -> None:
    rng = np.random.default_rng(11)
    if d.get("title"):
        tsz = fit(c.head, c.upper(d["title"]), CW, 96)
        c.enter(text_sprite(c.upper(d["title"]), c.head, tsz, c.text, 0.5), W / 2, TOP + 30, 0.0)
    sun = (SAFE + 110, TOP + 240)
    cx, cy = W / 2 + 70, MID - 10
    eye = (W / 2, BOTTOM - 70)
    q = ease_out(c.p(0.05, 0.4))
    if q > 0:
        g = soft_glow(230, (255, 200, 100, 140), 36)
        blit(c.canvas, g, sun[0] - g.width / 2, sun[1] - g.height / 2, q)
        blit(c.canvas, rounded(124, 124, 62, (255, 236, 170, 255)), sun[0] - 62, sun[1] - 62, q)
    mols: list[tuple[float, float]] = []
    while len(mols) < 11:
        x, y = rng.uniform(-1, 1), rng.uniform(-1, 1)
        if x * x + y * y <= 1 and all((cx + x * 240 - a) ** 2 + (cy + y * 150 - b) ** 2 > 70 ** 2 for a, b in mols):
            mols.append((cx + x * 240, cy + y * 150))
    rays_at = c.cue(d.get("rays_cue"), 1.0)
    qb = ease_in_out(c.p(0.25, 0.6))
    acc = rgba(c.accent, 0.95)
    segs: list[tuple[tuple[float, float], tuple[float, float], tuple]] = []
    if qb > 0:
        segs.append((sun, (sun[0] + (cx - sun[0]) * qb, sun[1] + (cy - sun[1]) * qb), (255, 250, 235, 235)))
    j = 0
    for (mx, my) in mols:
        a0 = rng.uniform(0, 2 * math.pi)
        for k in range(3):
            ang = a0 + k * 2 * math.pi / 3 + rng.uniform(-0.3, 0.3)
            ln = rng.uniform(95, 140)
            qr = ease_out(c.p(rays_at + 0.035 * j, 0.35))
            j += 1
            if qr > 0:
                segs.append(((mx, my), (mx + math.cos(ang) * ln * qr, my + math.sin(ang) * ln * qr), acc))
    for k, (mx, my) in enumerate(sorted(mols, key=lambda m: m[0])[::3][:4]):
        qe = ease_out(c.p(rays_at + 1.0 + 0.15 * k, 0.45))
        if qe > 0:
            dx, dy = eye[0] - mx, eye[1] - my
            dist = math.hypot(dx, dy)
            reach = (dist - 95) * qe
            segs.append(((mx, my), (mx + dx / dist * reach, my + dy / dist * reach), acc))

    def draw(dr: ImageDraw.ImageDraw, P: Callable) -> None:
        for (a, b, col) in segs:
            white = col[:3] == (255, 250, 235)
            dr.line([P(*a), P(*b)], fill=col, width=18 if white else 12)
            if not white and math.hypot(b[0] - a[0], b[1] - a[1]) > 30:
                ang = math.atan2(b[1] - a[1], b[0] - a[0])
                tip = P(b[0] + math.cos(ang) * 12, b[1] + math.sin(ang) * 12)
                l_ = P(b[0] + math.cos(ang + 2.55) * 13, b[1] + math.sin(ang + 2.55) * 13)
                r_ = P(b[0] + math.cos(ang - 2.55) * 13, b[1] + math.sin(ang - 2.55) * 13)
                dr.polygon([tip, l_, r_], fill=col)

    if segs:
        box = (0, TOP + 60, W, BOTTOM + 40)
        blit(c.canvas, line_layer(box, draw), box[0], box[1])
    qm = ease_out(c.p(0.7, 0.4))
    if qm > 0:
        for (mx, my) in mols:
            blit(c.canvas, rounded(30, 30, 15, rgba("#FFFFFF", 0.92)), mx - 15, my - 15, qm)
    qy = ease_out(c.p(rays_at + 0.9, 0.4))
    if qy > 0:
        ew, eh = 190, 64

        def eye_draw(dr: ImageDraw.ImageDraw, P: Callable) -> None:
            pts_top = [P(eye[0] - ew / 2 + ew * t / 40, eye[1] - eh * math.sin(math.pi * t / 40)) for t in range(41)]
            pts_bot = [P(eye[0] + ew / 2 - ew * t / 40, eye[1] + eh * math.sin(math.pi * t / 40)) for t in range(41)]
            dr.polygon(pts_top + pts_bot, fill=(255, 255, 255, 235))
            r1, r2 = 40, 17
            dr.ellipse([*P(eye[0] - r1, eye[1] - r1), *P(eye[0] + r1, eye[1] + r1)], fill=rgba(c.accent))
            dr.ellipse([*P(eye[0] - r2, eye[1] - r2), *P(eye[0] + r2, eye[1] + r2)], fill=(10, 12, 30, 255))

        box = (int(eye[0] - 120), int(eye[1] - 90), int(eye[0] + 120), int(eye[1] + 90))
        blit(c.canvas, line_layer(box, eye_draw), box[0], box[1] + (1 - qy) * 20, qy)


@lru_cache(maxsize=4)
def _sky(w: int, h: int, top: str, mid: str, low: str) -> Image.Image:
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
    a, b, c = (np.array(rgb(x), dtype=np.float32) for x in (top, mid, low))
    col = np.where(y < 0.55, a + (b - a) * (y / 0.55), b + (c - b) * ((y - 0.55) / 0.45))
    arr = np.broadcast_to(col, (h, w, 3)).astype(np.uint8)
    img = Image.fromarray(arr, "RGB").convert("RGBA")
    img.putalpha(rounded(w, h, 40, (255, 255, 255, 255)).getchannel("A"))
    return img


def card_sunset(c: Ctx, d: dict) -> None:
    pw, ph = CW, 640
    px, py = SAFE, MID - ph / 2 - 30
    q = ease_out(c.p(0.0, 0.5))
    if q > 0:
        blit(c.canvas, _sky(pw, ph, "#1C2450", "#E8743B", "#B8322A"), px, py + (1 - q) * 40, q)
        qs = ease_in_out(c.p(0.2, 1.6))
        sun_y = py + ph * (0.55 + 0.30 * qs)
        sun = supersample(200, 200, lambda dr, k: dr.ellipse((0, 0, 200 * k, 200 * k), fill=(255, 210, 120, 255)))
        glow = soft_glow(300, (255, 170, 80, 120), 40)
        clip = Image.new("RGBA", (pw, ph))
        blit(clip, glow, pw * 0.68 - glow.width / 2, sun_y - py - glow.height / 2)
        blit(clip, sun, pw * 0.68 - 100, sun_y - py - 100)
        ground = Image.new("RGBA", (pw, int(ph * 0.16)), (16, 10, 24, 255))
        clip.alpha_composite(ground, dest=(0, int(ph * 0.84)))
        mask = rounded(pw, ph, 40, (255, 255, 255, 255)).getchannel("A")
        clip.putalpha(Image.fromarray(np.minimum(np.asarray(clip.getchannel("A")), np.asarray(mask))))
        blit(c.canvas, clip, px, py + (1 - q) * 40, q)
    start = c.cue(d.get("cue"), 0.4)
    qv = c.p(start, 1.2)
    if qv > 0:
        vs = int(d.get("size", 230))
        sp = text_sprite(_count(d["value"], qv), c.head, vs, "#FFFFFF", 0.6)
        place(c.canvas, sp, px + 60, py + 60, "lt", alpha=min(1.0, qv * 3))
    if d.get("label"):
        c.enter(text_sprite(c.upper(d["label"]), c.head, fit(c.head, c.upper(d["label"]), pw - 120, 66), "#FFFFFF", 0.6),
                px + 60, py + 60 + int(d.get("size", 230)) * 0.78 + 50, start + 0.3, anchor="lt")
    if d.get("sub"):
        for i, ln in enumerate(wrap(c.body, 44, d["sub"], CW - 40)):
            c.enter(text_sprite(ln, c.body, 44, c.muted, 0.35), W / 2, py + ph + 70 + i * 58, c.cue(d.get("sub_cue"), start + 0.6))


def card_grid(c: Ctx, d: dict) -> None:
    cols, rows = int(d.get("cols", 7)), int(d.get("rows", 4))
    gap = 18
    cell = int(min((CW - gap * (cols - 1)) / cols, 108))
    gw, gh = cols * cell + (cols - 1) * gap, rows * cell + (rows - 1) * gap
    tsz = fit(c.head, c.upper(d.get("title", "")), CW, 84) if d.get("title") else 0
    total = (tsz * 1.3 + 60 if tsz else 0) + gh + (140 if d.get("label") else 0)
    y = MID - total / 2
    if tsz:
        sp = text_sprite(c.upper(d["title"]), c.head, tsz, c.text, 0.5)
        c.enter(sp, W / 2, y + sp.h / 2, 0.0)
        y += tsz * 1.3 + 60
    x0 = W / 2 - gw / 2
    fill = int(d.get("fill", cols * rows))
    start = c.cue(d.get("cue"), 0.3)
    qf = c.p(start, float(d.get("fill_time", 1.8)))
    filled = int(round(fill * ease_in_out(qf)))
    qa = ease_out(c.p(0.05, 0.4))
    for i in range(rows * cols):
        r_, k = divmod(i, cols)
        cx, cy = x0 + k * (cell + gap), y + r_ * (cell + gap)
        if i < filled:
            blit(c.canvas, rounded(cell, cell, cell // 4, rgba(c.accent)), cx, cy)
        else:
            blit(c.canvas, rounded(cell, cell, cell // 4, rgba("#FFFFFF", 0.09)), cx, cy, qa)
    if d.get("label"):
        c.enter(text_sprite(c.upper(d["label"]), c.head, fit(c.head, c.upper(d["label"]), CW, 70), c.text, 0.5),
                W / 2, y + gh + 90, c.cue(d.get("label_cue"), start + 0.8))


def card_timeline(c: Ctx, d: dict) -> None:
    head_y = MID - 170
    if d.get("parts"):
        gap, size = 30, int(d.get("size", 170))
        widths = [fonts.text_width(c.head, size, p["text"]) for p in d["parts"]]
        while sum(widths) + gap * (len(widths) - 1) > CW and size > 60:
            size = int(size * 0.94)
            widths = [fonts.text_width(c.head, size, p["text"]) for p in d["parts"]]
        x = W / 2 - (sum(widths) + gap * (len(widths) - 1)) / 2
        for i, (p, wd) in enumerate(zip(d["parts"], widths)):
            col = c.accent if p.get("accent") else c.text
            c.enter(text_sprite(p["text"], c.head, size, col, 0.5, glow=c.accent if p.get("accent") else ""),
                    x + wd / 2, head_y, c.cue(p.get("cue"), 0.1 + 0.2 * i), kind="pop",
                    ghost=0.2 if p.get("cue") else 0.0)
            x += wd + gap
    ly = MID + 160
    x0, x1 = SAFE + 130, W - SAFE - 130
    start = c.cue(d.get("cue"), 0.7)
    q = ease_in_out(c.p(start, 0.9))
    blit(c.canvas, rounded(int(x1 - x0), 12, 6, rgba("#FFFFFF", 0.12)), x0, ly - 6, ease_out(c.p(min(start - 0.2, 0.3), 0.3)))
    if q > 0:
        blit(c.canvas, rounded(max(12, int((x1 - x0) * q)), 12, 6, rgba(c.accent)), x0, ly - 6)
    for side, (xx, node, st) in enumerate([(x0, d["left"], start - 0.1), (x1, d["right"], start + 0.85)]):
        qn = c.p(st, 0.35)
        if qn <= 0:
            continue
        col = c.accent if side else c.text
        dot = rounded(54, 54, 27, rgba(col))
        e = ease_back(qn)
        blit(c.canvas, dot.resize((max(2, int(54 * e)),) * 2, Image.BICUBIC), xx - 27 * e, ly - 27 * e, min(1, qn * 2))
        place(c.canvas, text_sprite(c.upper(node["label"]), c.body, 40, c.muted, 0.35), xx, ly - 60, "mb", alpha=min(1, qn * 2))
        place(c.canvas, text_sprite(node["value"], c.head, 92, col, 0.5), xx, ly + 60, "mt", alpha=min(1, qn * 2))
    if d.get("note"):
        c.enter(text_sprite(d["note"], c.body, 42, c.muted, 0.35), W / 2, ly + 230, c.cue(d.get("note_cue"), start + 1.2))


CARDS: dict[str, Callable[[Ctx, dict], None]] = {
    "title": card_title, "equation": card_equation, "bars": card_bars, "stat": card_stat,
    "alert": card_alert, "compare": card_compare, "list": card_list, "pairs": card_pairs,
    "ring": card_ring, "spectrum": card_spectrum, "scatter": card_scatter, "sunset": card_sunset,
    "grid": card_grid, "timeline": card_timeline,
}


def _lines(text: str, width: int = 14, max_lines: int = 3) -> str:
    lines: list[str] = []
    cur = ""
    for w in str(text).split():
        if cur and len(cur) + 1 + len(w) > width:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    if cur:
        lines.append(cur)
    return "\n".join(lines[:max_lines]) or " "


def _pillow_v3(card: dict) -> dict | None:
    """Motion Engine v3 scenes as the nearest classic card (Pillow fallback, and the text audit's first repair)."""
    t, g = card.get("type"), card.get
    s = lambda v, n=40: str(v or "")[:n]  # noqa: E731
    lst = lambda xs, title="", footer="": {"type": "list", "title": s(title, 30), "footer": s(footer, 40),  # noqa: E731
                                           "items": [{"text": s(x, 36), "strike": False} for x in xs[:4] if str(x or "").strip()]}
    if t in ("bars3d", "scale"):
        items = [{"label": s(i.get("label"), 14), "value": float(i.get("value") or 0), "display": s(i.get("display"), 8)} for i in (g("items") or [])[:4]]
        return {"type": "bars", "title": s(g("title"), 30), "items": items, "note": s(g("note"), 40)}
    if t == "race":
        per = g("periods") or [""]
        items = [{"label": s(i.get("label"), 14), "value": float((i.get("values") or [0])[-1] or 0),
                  "display": f"{(i.get('values') or [0])[-1]}{(' ' + s(g('unit'), 4)) if g('unit') else ''}"[:8]} for i in (g("items") or [])[:4]]
        return {"type": "bars", "title": s(g("title") or per[-1], 30), "items": items, "note": s(per[-1], 20)}
    if t == "line":
        return {"type": "stat", "kicker": s(g("title"), 24), "value": s(g("display"), 9), "label": s(g("label"), 30), "sub": ""}
    if t == "donut":
        items = g("items") or []
        tot = sum(float(i.get("value") or 0) for i in items) or 1
        top = max(items, key=lambda i: float(i.get("value") or 0)) if items else {}
        return {"type": "ring", "kicker": s(g("title"), 24), "value": s(g("center") or f"{round(100 * float(top.get('value') or 0) / tot)}%", 9),
                "label": s(top.get("label"), 24), "sub": "", "sweep": round(float(top.get("value") or 0) / tot, 3)}
    if t in ("text3d", "swarm", "warp"):
        return {"type": "title", "kicker": "", "headline": _lines(g("text", "")), "sub": s(g("sub"), 48)}
    if t == "typo":
        return {"type": "title", "kicker": "", "headline": _lines(g("text", "")), "sub": ""}
    if t == "device3d":
        return {"type": "title", "kicker": s(g("screen"), 12), "headline": _lines(g("label") or g("device") or ""), "sub": s(g("sub"), 48)}
    if t in ("globe3d", "map"):
        names = [p.get("name", "") for p in (g("places") or [])] + list(g("countries") or [])
        return lst(names, g("label") or g("title"), g("sub") or g("label") if t == "map" else g("sub"))
    if t == "route":
        return {"type": "pairs", "title": s(g("label"), 24), "items": [{"from": s(g("from"), 16), "to": s(g("to"), 16)}]}
    if t in ("collapse", "dominoes"):
        xs = g("blocks") if t == "collapse" else g("items")
        return {"type": "list", "title": s(g("title"), 30), "footer": s(g("result"), 40),
                "items": [{"text": s(x, 36), "strike": True} for x in (xs or [])[:4]]}
    if t == "pile":
        return {"type": "stat", "kicker": s(g("title"), 24), "value": s(g("display") or g("count"), 9), "label": s(g("label"), 30), "sub": ""}
    if t == "whiteboard":
        return lst([i.get("label", "") for i in g("items") or []], g("title"))
    if t == "scribble":
        return {"type": "title", "kicker": "", "headline": _lines(g("text", "")), "sub": s(g("note"), 48)}
    if t == "terminal":
        return lst([str(x).replace("$ ", "", 1) for x in g("lines") or []], g("title"))
    if t == "diff":
        return {"type": "pairs", "title": s(g("title"), 24),
                "items": [{"from": s(a, 16), "to": s(b, 16)} for a, b in zip(g("removed") or [], g("added") or [])][:3]}
    if t == "sort":
        return {"type": "title", "kicker": s(g("label"), 12), "headline": _lines(g("title") or "SORTING"), "sub": ""}
    if t == "network":
        fr, to = g("from") or {}, g("to") or {}
        return {"type": "equation", "kicker": s(g("label"), 24), "note": s(g("packet"), 20),
                "parts": [{"text": s(fr.get("label"), 10), "label": "", "accent": False}, {"text": ">", "accent": False},
                          {"text": s(to.get("label"), 10), "label": "", "accent": True}]}
    if t == "hardware":
        return lst([f"{p.get('label', '')}: {p.get('value', '')}" for p in g("parts") or []], g("title"), g("note"))
    if t == "mockui":
        return lst([st.get("label", "") for st in g("steps") or []], g("app"), g("result"))
    if t == "search":
        return lst(g("results") or [], g("query"), g("label"))
    if t == "meter":
        return {"type": "ring", "kicker": s(g("label"), 24), "value": s(g("display") or f"{round(100 * float(g('value') or 0))}%", 9),
                "label": "", "sub": "", "sweep": max(0.0, min(1.0, float(g("value") or 0)))}
    if t == "quiz":
        opts = g("options") or ["", ""]
        ans = g("answer") if g("answer") in (0, 1) else 0
        return {"type": "title", "kicker": s(g("verdict"), 12), "headline": _lines(opts[ans] if len(opts) > ans else ""),
                "sub": s(g("question"), 48), "strike": s(opts[1 - ans] if len(opts) > 1 else "", 30)}
    return None


def pillow_card(card: dict) -> dict:
    """Motion Engine v2 scene types drawn with the nearest Pillow card (used only by the fallback renderer)."""
    t = card.get("type")
    if t in CARDS:
        return card
    g = card.get
    if t == "chat":
        return {"type": "title", "kicker": "AI CHAT", "headline": _lines(g("verdict") or "AI SAYS"), "sub": str(g("ai", ""))[:90]}
    if t == "lock":
        return {"type": "pairs", "title": str(g("label", "")), "items": [{"from": str(g("plain", "")), "to": str(g("cipher", ""))}]}
    if t in ("flow", "neural"):
        names = [s.get("label", "") for s in g("steps", [])] if t == "flow" else [g("input") or "INPUT", "AI", g("output") or "OUTPUT"]
        parts: list[dict] = []
        for i, nm in enumerate(names[:4]):
            if i:
                parts.append({"text": ">", "accent": False})
            parts.append({"text": str(nm)[:10], "label": "", "accent": i == len(names[:4]) - 1})
        return {"type": "equation", "kicker": str(g("title") or g("label") or ""), "parts": parts, "note": str(g("note") or g("sub") or "")}
    if t in ("icons", "code", "phone"):
        src = [i.get("label", "") for i in g("items", [])] if t == "icons" else list(g("lines", []))
        return {"type": "list", "title": str(g("title") or g("label") or g("app") or ""),
                "items": [{"text": str(x)[:40], "strike": False} for x in src[:4]], "footer": str(g("footer") or g("note") or "")}
    if t == "kinetic":
        return {"type": "title", "kicker": "", "headline": _lines(g("text", "")), "sub": ""}
    v3 = _pillow_v3(card)
    if v3 is not None:
        return v3
    head = g("core") or g("word") or g("label") or ""
    return {"type": "title", "kicker": str(g("label", "")) if (g("core") or g("word")) else "", "headline": _lines(head),
            "sub": str(g("sub", ""))}


# --------------------------------------------------------------------------- header + renderer
def header_layer(theme: dict, series: str) -> Image.Image:
    img = Image.new("RGBA", (W, H))
    if not series:
        return img
    style = theme.get("header", "pill")
    sp = text_sprite(series.upper(), theme["font_body"], 38, theme["bg_top"] if style == "solid" else theme["accent"],
                     0.0, tracking=0.14)
    pw, ph = int(sp.w + 64), 74
    x, y = W / 2 - pw / 2, 178
    if style == "solid":
        blit(img, rounded(pw, ph, ph // 2, rgba(theme["accent"])), x, y)
    elif style == "pill":
        blit(img, rounded(pw, ph, ph // 2, rgba(theme["accent"], 0.10), rgba(theme["accent"], 0.8), 3), x, y)
    else:
        blit(img, rounded(16, 16, 8, rgba(theme["accent"])), x + 6, y + ph / 2 - 8)
    place(img, sp, W / 2 + (10 if style == "plain" else 0), y + ph / 2, "mm")
    return img


class CardTrack:
    """Frame generator for the whole video's card layer."""

    def __init__(self, theme: dict, series: str, cards: list[dict], spans: list[tuple[float, float]],
                 cues: list[list[tuple[str, float]]], duration: float, broll: bool = False):
        self.theme, self.cards, self.spans, self.cues = theme, cards, spans, cues
        self.duration = duration
        self.nframes = int(math.ceil(duration * FPS))
        self.header = header_layer(theme, series)
        self.broll = broll

    def render_card(self, i: int, t: float) -> tuple[Image.Image, float]:
        t0, t1 = self.spans[i]
        c = Ctx(self.theme, self.cards[i], t1 - t0, self.cues[i], first=(i == 0), broll=self.broll)
        c.canvas = self.header.copy()
        c.t = t
        CARDS[self.cards[i]["type"]](c, self.cards[i])
        return c.canvas, c.end

    def card_at(self, t: float) -> int:
        for i, (t0, t1) in enumerate(self.spans):
            if t0 <= t < t1:
                return i
        return len(self.spans) - 1

    def frames(self) -> Iterator[bytes]:
        static: dict[int, bytes] = {}
        ends: dict[int, float] = {}
        for f in range(self.nframes):
            t = f / FPS
            i = self.card_at(t)
            lt = t - self.spans[i][0]
            if i in static:
                yield static[i]
                continue
            img, end = self.render_card(i, lt)
            ends[i] = end
            if lt >= end + 0.04:
                static[i] = img.tobytes()
                yield static[i]
            else:
                yield img.tobytes()

    def still(self, i: int, settle: bool = True) -> Image.Image:
        """The settled look of card i (for previews/thumbnails)."""
        _, end = self.render_card(i, 0.0)
        img, _ = self.render_card(i, end + 0.1 if settle else 0.0)
        return img


# --------------------------------------------------------------------------- background plate
def background_plate(theme: dict, seed: int, scale: int = 2) -> Image.Image:
    w, h = W * scale, H * scale
    rng = np.random.default_rng(seed)
    top = np.array(rgb(theme["bg_top"]), dtype=np.float32)
    bot = np.array(rgb(theme["bg_bottom"]), dtype=np.float32)
    acc = np.array(rgb(theme["accent"]), dtype=np.float32)
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
    img = np.broadcast_to(top + (bot - top) * y, (h, w, 3)).copy()
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    for _ in range(int(theme.get("glows", 3))):
        cx, cy = rng.uniform(0.1, 0.9) * w, rng.uniform(0.05, 0.75) * h
        r = rng.uniform(0.22, 0.42) * w
        s = rng.uniform(0.06, 0.13) * float(theme.get("glow_strength", 1.0))
        g = np.exp(-((xx - cx) ** 2 + (yy - cy) ** 2) / (2 * r * r)) * s
        img += (acc - img) * g[:, :, None]
    pat = theme.get("pattern", "dots")
    if pat != "none":
        layer = Image.new("L", (w, h), 0)
        dr = ImageDraw.Draw(layer)
        if pat == "dots":
            step = 64 * scale
            for py in range(step // 2, h, step):
                for px in range(step // 2, w, step):
                    dr.ellipse((px - 3 * scale, py - 3 * scale, px + 3 * scale, py + 3 * scale), fill=255)
            amt = 0.10
        elif pat == "lines":
            step = 88 * scale
            for k in range(-h, w, step):
                dr.line([(k, 0), (k + h, h)], fill=255, width=2 * scale)
            amt = 0.05
        elif pat == "arcs":
            ox, oy = w * 1.05, h * 0.02
            for r in range(120 * scale, int(h * 1.3), 70 * scale):
                dr.ellipse((ox - r, oy - r, ox + r, oy + r), outline=255, width=2 * scale)
            amt = 0.06
        elif pat == "stars":
            for _ in range(int(260 * scale)):
                px, py = rng.uniform(0, w), rng.uniform(0, h * 0.8)
                rr = rng.uniform(0.6, 2.2) * scale
                dr.ellipse((px - rr, py - rr, px + rr, py + rr), fill=int(rng.uniform(90, 255)))
            amt = 0.5
        else:
            amt = 0.0
        a = np.asarray(layer, dtype=np.float32)[:, :, None] / 255.0 * amt
        ink = np.array(rgb(theme.get("text", "#FFFFFF")), dtype=np.float32)
        img = img * (1 - a) + ink * a
    rx, ry = (xx - w / 2) / (w / 2), (yy - h / 2) / (h / 2)
    vig = 1 - 0.38 * np.clip(np.sqrt(rx ** 2 * 0.8 + ry ** 2) - 0.55, 0, 1) ** 1.4
    img *= vig[:, :, None]
    img += rng.normal(0, 2.4, (h, w, 1)).astype(np.float32)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB")
