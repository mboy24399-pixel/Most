"""Video specs: the script (beats), the visual plan (cards) and the style choices.

Script markup inside a beat's "say" text:
  [72|seventy two]   caption shows "72", the voice says "seventy two"
  *word*             caption shows the word in the accent colour (emphasis)
Plain words are both shown and spoken.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .util import read_json

CARD_TYPES = {
    "title", "equation", "bars", "stat", "compare", "list", "pairs", "ring",
    "spectrum", "scatter", "sunset", "grid", "alert", "timeline",
    # Motion Engine v2 scenes (the Pillow fallback maps them onto the cards above)
    "chat", "lock", "flow", "icons", "code", "neural", "globe", "chip", "phone", "wave", "kinetic", "reveal",
    # Motion Engine v3 scenes
    "device3d", "globe3d", "bars3d", "text3d", "collapse", "pile", "dominoes", "swarm", "warp", "whiteboard",
    "scribble", "map", "route", "race", "line", "donut", "scale", "terminal", "diff", "sort", "network",
    "hardware", "mockui", "search", "meter", "quiz", "typo",
}

_TOKEN = re.compile(r"\[([^\]|]*)\|([^\]]*)\]([^\s\[]*)|(\S+)")
_NORM = re.compile(r"[^a-z0-9']+")


def norm(word: str) -> str:
    """Normalise a word for matching: lowercase alphanumerics (and apostrophes)."""
    return _NORM.sub("", word.lower().replace("’", "'")).strip("'")


@dataclass
class Token:
    display: str              # caption text
    spoken: list[str]         # words handed to the TTS (punctuation kept)
    beat: int
    emphasis: bool = False
    start: float = 0.0        # filled in after timing
    end: float = 0.0


@dataclass
class Beat:
    index: int
    say: str
    card: dict
    tokens: list[Token] = field(default_factory=list)
    start: float = 0.0
    end: float = 0.0

    @property
    def tts_text(self) -> str:
        return " ".join(w for t in self.tokens for w in t.spoken)


@dataclass
class Spec:
    slug: str
    title: str
    raw: dict
    beats: list[Beat]

    @property
    def voice(self) -> dict:
        return self.raw.get("voice", {})

    @property
    def style(self) -> dict:
        return self.raw.get("style", {})

    @property
    def post(self) -> dict:
        return self.raw.get("post", {})

    @property
    def tokens(self) -> list[Token]:
        return [t for b in self.beats for t in b.tokens]


def parse_say(text: str, beat: int) -> list[Token]:
    tokens: list[Token] = []
    for m in _TOKEN.finditer(text.strip()):
        if m.group(4) is not None:
            word = m.group(4)
            emph = word.startswith("*") and word.rstrip(".,!?;:").endswith("*") and len(word) > 2
            clean = word.replace("*", "")
            tokens.append(Token(display=clean, spoken=[clean], beat=beat, emphasis=emph))
        else:
            disp, spoken, trail = m.group(1), m.group(2).split(), m.group(3) or ""
            if not spoken:
                raise ValueError(f"empty spoken part in markup: {m.group(0)!r}")
            emph = disp.startswith("*") and disp.endswith("*") and len(disp) > 2
            disp = disp.replace("*", "")
            spoken[-1] += trail
            tokens.append(Token(display=disp + trail, spoken=spoken, beat=beat, emphasis=emph))
    return tokens


def validate(raw: dict) -> list[str]:
    """Return a list of problems (empty when the spec is usable)."""
    problems = []
    for key in ("slug", "title", "beats", "post"):
        if key not in raw:
            problems.append(f"missing '{key}'")
    beats = raw.get("beats") or []
    if not 3 <= len(beats) <= 13:
        problems.append(f"need 3-13 beats, got {len(beats)}")
    words = 0
    for i, b in enumerate(beats):
        if not str(b.get("say", "")).strip():
            problems.append(f"beat {i}: empty 'say'")
        card = b.get("card") or {}
        if card.get("type") not in CARD_TYPES:
            problems.append(f"beat {i}: unknown card type {card.get('type')!r}")
        try:
            words += sum(len(t.spoken) for t in parse_say(str(b.get("say", "")), i))
        except ValueError as e:
            problems.append(f"beat {i}: {e}")
    if beats and not 55 <= words <= 140:
        problems.append(f"script has {words} spoken words; 55-140 fits 20-46 s")
    post = raw.get("post") or {}
    if not post.get("description"):
        problems.append("post.description missing")
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", str(raw.get("slug", ""))):
        problems.append("slug must be lowercase-kebab-case")
    return problems


def load_spec(path: Path | str | dict) -> Spec:
    raw = path if isinstance(path, dict) else read_json(Path(path))
    problems = validate(raw)
    if problems:
        raise ValueError("invalid spec: " + "; ".join(problems))
    beats = [Beat(index=i, say=b["say"], card=b["card"], tokens=parse_say(b["say"], i))
             for i, b in enumerate(raw["beats"])]
    return Spec(slug=raw["slug"], title=raw["title"], raw=raw, beats=beats)


def spec_inputs(spec: Spec) -> dict[str, Any]:
    """The parts of a spec that affect audio (used for cache keys)."""
    return {"beats": [b.tts_text for b in spec.beats], "voice": spec.voice}
