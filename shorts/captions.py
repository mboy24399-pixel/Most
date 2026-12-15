"""Word-level burned captions as an .ass file.

Each word is its own positioned event, so the active word can be boxed, scaled
or recoloured without libass re-flowing the line. Three looks:
  box    - active word on an accent rounded box (dark text), others white
  color  - active word in the accent colour with a small scale pop
  pop    - words appear one by one as spoken, each popping in, newest in accent
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from . import fonts
from .util import H, W


def ass_color(hex_color: str, alpha: float = 1.0) -> str:
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    a = int(round((1 - alpha) * 255))
    return f"&H{a:02X}{b:02X}{g:02X}{r:02X}"


def ts(t: float) -> str:
    t = max(0.0, t)
    cs = int(round(t * 100))
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def _esc(text: str) -> str:
    return text.replace("\\", "/").replace("{", "(").replace("}", ")")


def rounded_rect(w: float, h: float, r: float) -> str:
    r = min(r, w / 2, h / 2)
    k = r * 0.4477  # control-point offset for a circular arc
    return (f"m {r:.0f} 0 l {w - r:.0f} 0 b {w - k:.0f} 0 {w:.0f} {k:.0f} {w:.0f} {r:.0f} "
            f"l {w:.0f} {h - r:.0f} b {w:.0f} {h - k:.0f} {w - k:.0f} {h:.0f} {w - r:.0f} {h:.0f} "
            f"l {r:.0f} {h:.0f} b {k:.0f} {h:.0f} 0 {h - k:.0f} 0 {h - r:.0f} "
            f"l 0 {r:.0f} b 0 {k:.0f} {k:.0f} 0 {r:.0f} 0")


@dataclass
class _Placed:
    text: str
    x: float
    y: float
    w: float
    start: float
    end: float
    emphasis: bool


def _chunks(tokens: list[dict], max_words: int) -> list[list[dict]]:
    chunks: list[list[dict]] = []
    cur: list[dict] = []
    for i, tok in enumerate(tokens):
        if cur:
            prev = cur[-1]
            gap = tok["start"] - prev["end"]
            if (len(cur) >= max_words or prev["display"][-1:] in ".?!" or tok["beat"] != prev["beat"]
                    or gap > 0.45):
                chunks.append(cur)
                cur = []
        cur.append(tok)
    if cur:
        chunks.append(cur)
    # avoid a lonely last word when the previous chunk of the same sentence has room
    merged: list[list[dict]] = []
    for ch in chunks:
        if (merged and len(ch) == 1 and len(merged[-1]) < max_words + 1 and merged[-1][-1]["beat"] == ch[0]["beat"]
                and merged[-1][-1]["display"][-1:] not in ".?!" and ch[0]["start"] - merged[-1][-1]["end"] < 0.3):
            merged[-1].append(ch[0])
        else:
            merged.append(ch)
    return merged


def build_ass(tokens: list[dict], style: dict, theme: dict, duration: float, out: Path) -> int:
    """Write the .ass file; returns the number of dialogue events."""
    font = style.get("font", "Montserrat-ExtraBold.ttf")
    em = int(style.get("size", 84))
    mode = style.get("mode", "box")
    upper = style.get("upper", True)
    max_words = int(style.get("max_words", 3))
    max_w = float(style.get("max_width", 820))
    y_center = float(style.get("y", 1380))
    line_h = em * float(style.get("line_gap", 1.18))
    text_c = style.get("text", "#FFFFFF")
    accent = theme["accent"]
    active_text = style.get("active_text", theme.get("bg_top", "#000000"))
    outline = float(style.get("outline", 7))
    shadow = float(style.get("shadow", 3))
    family, bold = fonts.ass_family(font)
    fs = fonts.ass_size(font, em)
    pf = fonts.pil(font, em)
    # word gap: a space plus room for both words' outlines, so neighbours never touch
    space = max(pf.getlength(" "), em * 0.24) + outline * 1.4

    events: list[str] = []
    for chunk in _chunks(tokens, max_words):
        words = [(t["display"].upper() if upper else t["display"]) for t in chunk]
        widths = [fonts.text_width(font, em, w) for w in words]
        # greedy wrap into at most two lines, shrinking if needed
        scale = 1.0
        while True:
            lines: list[list[int]] = [[]]
            cur = 0.0
            for i, wd in enumerate(widths):
                wd *= scale
                need = wd if not lines[-1] else cur + space * scale + wd
                if lines[-1] and need > max_w:
                    lines.append([i])
                    cur = wd
                else:
                    lines[-1].append(i)
                    cur = need
            if len(lines) <= 2 or scale < 0.6:
                break
            scale *= 0.9
        placed: list[_Placed] = []
        top = y_center - (len(lines) - 1) * line_h * scale / 2
        for li, line in enumerate(lines):
            total = sum(widths[i] * scale for i in line) + space * scale * (len(line) - 1)
            x = W / 2 - total / 2
            for i in line:
                wd = widths[i] * scale
                placed.append(_Placed(words[i], x + wd / 2, top + li * line_h * scale, wd,
                                      chunk[i]["start"], chunk[i]["end"], bool(chunk[i].get("emphasis"))))
                x += wd + space * scale
        c_start = max(0.0, chunk[0]["start"] - 0.06)
        nxt = tokens[tokens.index(chunk[-1]) + 1]["start"] - 0.06 if tokens.index(chunk[-1]) + 1 < len(tokens) else duration
        c_end = min(nxt, chunk[-1]["end"] + 0.55, duration)
        c_end = max(c_end, chunk[-1]["end"] + 0.05) if c_end < nxt else c_end
        bounds = [c_start] + [max(c_start, p.start - 0.03) for p in placed[1:]] + [c_end]
        fsz = fs * scale
        for k in range(len(placed)):
            s0, s1 = bounds[k], bounds[k + 1]
            if s1 - s0 < 0.01:
                continue
            for j, p in enumerate(placed):
                if mode == "pop" and j > k:
                    continue
                active = j == k
                pos = f"\\an5\\pos({p.x:.0f},{p.y:.0f})\\fs{fsz:.1f}"
                base = f"\\bord{outline:.0f}\\shad{shadow:.0f}\\3c{ass_color('#000000', 0.85)}\\4c{ass_color('#000000', 0.55)}"
                color = accent if p.emphasis else text_c
                if active and mode == "box":
                    pad_x, pad_y = em * 0.20 * scale, em * 0.10 * scale
                    bw, bh = p.w + 2 * pad_x, line_h * scale * 0.86 + 2 * pad_y
                    events.append(
                        f"Dialogue: 0,{ts(s0)},{ts(s1)},Cap,,0,0,0,,{{\\an7\\pos({p.x - bw / 2:.0f},{p.y - bh / 2:.0f})"
                        f"\\p1\\bord0\\shad0\\c{ass_color(accent)}\\fscx100\\fscy100}}{rounded_rect(bw, bh, em * 0.18)}{{\\p0}}")
                    tags = f"{pos}\\bord0\\shad0\\c{ass_color(active_text)}"
                elif active and mode == "color":
                    tags = (f"{pos}{base}\\c{ass_color(accent)}\\fscx94\\fscy94\\t(0,90,\\fscx105\\fscy105)"
                            f"\\t(90,170,\\fscx100\\fscy100)")
                elif active and mode == "pop":
                    tags = (f"{pos}{base}\\c{ass_color(accent)}\\fscx70\\fscy70\\t(0,110,\\fscx106\\fscy106)"
                            f"\\t(110,190,\\fscx100\\fscy100)")
                else:
                    tags = f"{pos}{base}\\c{ass_color(color)}"
                events.append(f"Dialogue: 1,{ts(s0)},{ts(s1)},Cap,,0,0,0,,{{{tags}}}{_esc(p.text)}")

    prog = style.get("progress")
    if prog:
        y0, hgt = float(prog.get("y", 0)), float(prog.get("h", 10))
        d_ms = int(duration * 1000)
        bar = f"m 0 {y0:.0f} l {W} {y0:.0f} {W} {y0 + hgt:.0f} 0 {y0 + hgt:.0f}"
        events.append(f"Dialogue: 0,{ts(0)},{ts(duration)},Cap,,0,0,0,,{{\\an7\\pos(0,0)\\p1\\bord0\\shad0"
                      f"\\c{ass_color('#FFFFFF', 0.18)}}}{bar}{{\\p0}}")
        events.append(f"Dialogue: 1,{ts(0)},{ts(duration)},Cap,,0,0,0,,{{\\an7\\pos(0,0)\\p1\\bord0\\shad0"
                      f"\\c{ass_color(accent)}\\clip(0,0,0,{H})\\t(0,{d_ms},\\clip(0,0,{W},{H}))}}{bar}{{\\p0}}")

    header = f"""[Script Info]
; generated by shorts pipeline
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 2
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,{family},{fs:.1f},{ass_color(text_c)},{ass_color(accent)},{ass_color('#000000', 0.85)},{ass_color('#000000', 0.55)},{-1 if bold else 0},0,0,0,100,100,0,0,1,{outline:.0f},{shadow:.0f},5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    out.write_text(header + "\n".join(events) + "\n", encoding="utf-8")
    return len(events)
