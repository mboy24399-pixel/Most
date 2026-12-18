"""Word timing: map engine timings, ASR words or plain proportions onto script words.

Three sources, best first:
  * TTS-native: Kokoro's own per-phoneme durations (exact; what the model spoke)
  * faster-whisper: word timestamps from ASR, aligned back onto the script words
  * proportional: phoneme-length weighting inside the detected speech region
"""
from __future__ import annotations

import difflib
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Sequence

import numpy as np

from .spec import norm
from .util import MODELS

PUNCT = set(";:,.!?¡¿—…\"«»“”()[]-–'")
STRESS = set("ˈˌː")


@dataclass
class WordTime:
    word: str
    start: float
    end: float


@dataclass
class _PhWord:
    text: str
    start: float
    end: float


def _phoneme_words(timings: Sequence) -> list[_PhWord]:
    groups, cur = [], []
    for tm in timings:
        if tm.phoneme == " ":
            if cur:
                groups.append(cur)
                cur = []
        else:
            cur.append(tm)
    if cur:
        groups.append(cur)
    out = []
    for g in groups:
        core = [tm for tm in g if tm.phoneme not in PUNCT]
        if not core:
            continue
        text = "".join(tm.phoneme for tm in core if tm.phoneme not in STRESS)
        out.append(_PhWord(text, core[0].start, core[-1].end))
    return out


def map_phoneme_timings(words: Sequence[str], timings: Sequence,
                        phonemize: Callable[[str], str]) -> list[WordTime] | None:
    """Assign each script word a time span from per-phoneme timings.

    espeak sometimes merges ("I am" -> "aɪɐm") or splits words, so the script
    words and the phoneme words are aligned by dynamic programming on their
    phoneme lengths, allowing up to 3:3 groupings.
    """
    ph = _phoneme_words(timings)
    if not ph:
        return None
    iso_len = []
    for w in words:
        core = "".join(c for c in w if c not in PUNCT)
        p = phonemize(core) if core else ""
        iso_len.append(len([c for c in p if c not in PUNCT and c not in STRESS and c != " "]))
    idx = [i for i, n in enumerate(iso_len) if n > 0]        # words that make sound
    lt = [iso_len[i] for i in idx]
    lp = [len(p.text) for p in ph]
    n, m = len(lt), len(lp)
    inf = float("inf")
    dp = [[inf] * (m + 1) for _ in range(n + 1)]
    back: list[list[tuple | None]] = [[None] * (m + 1) for _ in range(n + 1)]
    dp[0][0] = 0.0
    moves = [(a, b) for a in (1, 2, 3) for b in (1, 2, 3)] + [(1, 0), (0, 1)]
    for i in range(n + 1):
        for j in range(m + 1):
            if dp[i][j] == inf:
                continue
            for a, b in moves:
                if i + a > n or j + b > m:
                    continue
                if a == 0 or b == 0:
                    c = 1.5
                else:
                    x, y = sum(lt[i:i + a]), sum(lp[j:j + b])
                    c = abs(x - y) / max(x, y, 1) + 0.35 * (a + b - 2)
                if dp[i][j] + c < dp[i + a][j + b]:
                    dp[i + a][j + b] = dp[i][j] + c
                    back[i + a][j + b] = (i, j, a, b)
    if dp[n][m] == inf:
        return None
    spans: list[tuple[float, float] | None] = [None] * n
    i, j = n, m
    while (i, j) != (0, 0):
        pi, pj, a, b = back[i][j]  # type: ignore[misc]
        if a and b:
            s, e = ph[pj].start, ph[pj + b - 1].end
            total = sum(lt[pi:pi + a])
            cur = s
            for k in range(a):
                dur = (e - s) * lt[pi + k] / total
                spans[pi + k] = (cur, cur + dur)
                cur += dur
        i, j = pi, pj
    out: list[WordTime] = []
    filled = _fill_gaps([spans[idx.index(k)] if k in idx else None for k in range(len(words))])
    for w, (s, e) in zip(words, filled):
        out.append(WordTime(w, s, e))
    return out


def _fill_gaps(spans: list[tuple[float, float] | None]) -> list[tuple[float, float]]:
    """Give silent/unmatched words a zero-length span at the neighbouring boundary."""
    out: list[tuple[float, float]] = []
    for k, sp in enumerate(spans):
        if sp is not None:
            out.append(sp)
            continue
        prev_end = out[-1][1] if out else None
        nxt = next((s for s in spans[k + 1:] if s is not None), None)
        if prev_end is not None and nxt is not None:
            out.append((prev_end, max(prev_end, nxt[0])))
        elif prev_end is not None:
            out.append((prev_end, prev_end))
        elif nxt is not None:
            out.append((nxt[0], nxt[0]))
        else:
            out.append((0.0, 0.0))
    return out


# --------------------------------------------------------------------------- whisper
_whisper_model = None
_whisper_error: str | None = None


def whisper_available(model_name: str) -> tuple[bool, str]:
    """Load (download if needed) the faster-whisper model once; report why not."""
    global _whisper_model, _whisper_error
    if _whisper_model is not None:
        return True, "loaded"
    if _whisper_error is not None:
        return False, _whisper_error
    try:
        from faster_whisper import WhisperModel
        _whisper_model = WhisperModel(model_name, device="cpu", compute_type="int8",
                                      download_root=str(MODELS / "whisper"))
        return True, "loaded"
    except Exception as e:  # noqa: BLE001 - any failure means "use the fallback"
        _whisper_error = f"{type(e).__name__}: {str(e).splitlines()[0][:200]}"
        return False, _whisper_error


def audio_16k(wav: Path) -> np.ndarray:
    """The file as 16 kHz mono float32 samples, decoded by ffmpeg (the input faster-whisper expects).

    Handing faster-whisper an array keeps it from opening the file itself through PyAV: newer PyAV
    releases reject the `metadata_errors` argument faster-whisper passes to av.open()."""
    proc = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", str(wav),
                           "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
                          capture_output=True, check=True, timeout=300)
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def whisper_words(wav: Path, model_name: str, prompt: str = "", vad: bool = False) -> list[WordTime]:
    ok, why = whisper_available(model_name)
    if not ok:
        raise RuntimeError(f"faster-whisper unavailable: {why}")
    segments, _info = _whisper_model.transcribe(  # type: ignore[union-attr]
        audio_16k(wav), language="en", word_timestamps=True, vad_filter=vad, beam_size=5,
        initial_prompt=prompt[:800] or None, condition_on_previous_text=False)
    return [WordTime(w.word.strip(), float(w.start), float(w.end)) for s in segments for w in (s.words or [])]


_ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
_TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()


def number_words(n: int) -> list[str]:
    """0..9999 as the words a voice reads ("72" -> ["seventy", "two"])."""
    if n < 20:
        return [_ONES[n]]
    if n < 100:
        return [_TENS[n // 10 - 2]] + ([_ONES[n % 10]] if n % 10 else [])
    if n < 1000:
        return [_ONES[n // 100], "hundred"] + (number_words(n % 100) if n % 100 else [])
    return number_words(n // 1000) + ["thousand"] + (number_words(n % 1000) if n % 1000 else [])


def _spell_numbers(asr: Sequence[WordTime]) -> list[WordTime]:
    """Whisper writes numbers as digits ("72", "8%"); the script has them as spoken words."""
    out: list[WordTime] = []
    for w in asr:
        t = norm(w.word.replace(",", ""))
        pct = w.word.strip().rstrip(".,!?").endswith("%")
        if t.isdigit() and len(t) <= 4:
            words = number_words(int(t)) + (["percent"] if pct else [])
            step = (w.end - w.start) / len(words)
            out += [WordTime(x, w.start + i * step, w.start + (i + 1) * step) for i, x in enumerate(words)]
        else:
            out.append(w)
    return out


def align_asr(script_words: Sequence[str], asr: Sequence[WordTime]) -> tuple[list[WordTime], float]:
    """Project ASR timings onto the script's words; return (timings, match ratio)."""
    asr = _spell_numbers(asr)
    a = [norm(w) for w in script_words]
    b = [norm(w.word) for w in asr]
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    spans: list[tuple[float, float] | None] = [None] * len(a)
    matched = 0
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                spans[i1 + k] = (asr[j1 + k].start, asr[j1 + k].end)
            matched += i2 - i1
        elif tag == "replace":
            s, e = asr[j1].start, asr[j2 - 1].end
            lens = [max(1, len(x)) for x in a[i1:i2]]
            cur = s
            for k, ln in enumerate(lens):
                d = (e - s) * ln / sum(lens)
                spans[i1 + k] = (cur, cur + d)
                cur += d
    filled = _fill_gaps(spans)
    return [WordTime(w, s, e) for w, (s, e) in zip(script_words, filled)], matched / max(1, len(a))


# --------------------------------------------------------------------------- proportional
def proportional(words: Sequence[str], audio: np.ndarray, sr: int) -> list[WordTime]:
    """Last resort: spread words over the voiced region by length, pausing at punctuation."""
    frame = max(1, sr // 100)
    usable = len(audio) // frame * frame
    rms = np.sqrt((audio[:usable].reshape(-1, frame) ** 2).mean(1)) if usable else np.zeros(1)
    loud = np.where(rms > rms.max() * 10 ** (-40 / 20))[0] if rms.max() > 0 else np.array([0])
    t0, t1 = loud[0] * frame / sr, (loud[-1] + 1) * frame / sr
    weights, pauses = [], []
    for w in words:
        core = "".join(c for c in w if c.isalnum())
        weights.append(max(2, len(core)))
        pauses.append(5 if w[-1:] in ".!?" else 3 if w[-1:] in ",;:—" else 0)
    unit = (t1 - t0) / max(1, sum(weights) + sum(pauses[:-1]))
    out, cur = [], t0
    for w, wt, pz in zip(words, weights, pauses):
        out.append(WordTime(w, cur, cur + wt * unit))
        cur += (wt + pz) * unit
    return out
