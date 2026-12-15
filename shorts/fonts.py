"""Font loading and metrics shared by the card renderer and the caption writer."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import ImageFont

from .util import FONTS

FALLBACK = "DejaVuSans-Bold.ttf"


def font_path(name: str) -> Path:
    p = FONTS / name
    if not p.exists():
        raise FileNotFoundError(f"font {name} not found in {FONTS}")
    return p


@lru_cache(maxsize=None)
def _meta(name: str) -> tuple[str, bool, float, frozenset[int]]:
    tt = TTFont(str(font_path(name)), lazy=True)
    names = tt["name"]
    family = names.getDebugName(1) or name
    sub = (names.getDebugName(2) or "").lower()
    os2 = tt["OS/2"]
    ratio = tt["head"].unitsPerEm / (os2.usWinAscent + os2.usWinDescent)
    return family, "bold" in sub, ratio, frozenset(tt.getBestCmap().keys())


def ass_family(name: str) -> tuple[str, bool]:
    """Family name and bold flag that make libass pick exactly this file."""
    family, bold, _, _ = _meta(name)
    return family, bold


def ass_size(name: str, em_px: float) -> float:
    """libass sizes text by (winAscent+winDescent); convert from an em size in px."""
    return em_px / _meta(name)[2]


def has_glyphs(name: str, text: str) -> bool:
    cmap = _meta(name)[3]
    return all(ord(c) in cmap or c.isspace() for c in text)


@lru_cache(maxsize=512)
def pil(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(font_path(name)), max(4, int(size)))


def runs(name: str, text: str) -> list[tuple[str, str]]:
    """Split text into (font, chunk) runs, using the fallback font for missing glyphs."""
    cmap = _meta(name)[3]
    out: list[tuple[str, str]] = []
    for ch in text:
        f = name if (ord(ch) in cmap or ch.isspace()) else FALLBACK
        if out and out[-1][0] == f:
            out[-1] = (f, out[-1][1] + ch)
        else:
            out.append((f, ch))
    return out


def text_width(name: str, size: int, text: str) -> float:
    return sum(pil(f, size).getlength(chunk) for f, chunk in runs(name, text))
