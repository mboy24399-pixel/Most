"""Original background music and transition sounds, synthesised with numpy.

Nothing is sampled: pads are additive sine partials, plucks are decaying
harmonics, the reverb is convolution with a synthetic noise tail. Each video
gets its own key, progression, tempo and texture from its spec.
"""
from __future__ import annotations

import numpy as np

SR = 48000
_NOTES = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6,
          "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}
_QUALITY = {
    "maj": [0, 4, 7], "min": [0, 3, 7], "maj7": [0, 4, 7, 11], "min7": [0, 3, 7, 10],
    "add9": [0, 4, 7, 14], "madd9": [0, 3, 7, 14], "sus2": [0, 2, 7], "sus4": [0, 5, 7],
    "maj9": [0, 4, 7, 11, 14], "min9": [0, 3, 7, 10, 14], "6": [0, 4, 7, 9],
}


def _hz(midi: float) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


def _env(n: int, attack: int, release: int) -> np.ndarray:
    e = np.ones(n, dtype=np.float32)
    a, r = min(attack, n // 2), min(release, n // 2)
    if a:
        e[:a] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, a))
    if r:
        e[-r:] = 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, r))
    return e


def _voice_chord(root: int, quality: str) -> list[int]:
    """Spread a chord over a comfortable pad register (MIDI ~50-74)."""
    notes = [root + i for i in _QUALITY[quality]]
    out = []
    for n in notes:
        while n < 50:
            n += 12
        while n > 74:
            n -= 12
        out.append(n)
    return sorted(set(out))


def _pad_note(freq: float, n: int, rng: np.random.Generator, bright: float) -> np.ndarray:
    """Stereo additive tone: detuned partials with a slowly breathing upper spectrum."""
    t = np.arange(n, dtype=np.float32) / SR
    out = np.zeros((n, 2), dtype=np.float32)
    lfo = 0.5 + 0.5 * np.sin(2 * np.pi * rng.uniform(0.05, 0.12) * t + rng.uniform(0, 6.28))
    for k in range(1, 7):
        amp = (1.0 / k ** 1.7) * (bright ** (k - 1))
        if freq * k > 9000:
            break
        mod = 1.0 if k == 1 else (0.55 + 0.45 * lfo)
        for side, cents in ((0, -5.0), (1, 5.0)):
            f = freq * k * 2 ** (cents / 1200)
            out[:, side] += amp * mod * np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28))
    return out


def _reverb(x: np.ndarray, seconds: float, wet: float, rng: np.random.Generator) -> np.ndarray:
    n_ir = int(seconds * SR)
    decay = np.exp(-6.9 * np.arange(n_ir) / n_ir).astype(np.float32)   # -60 dB over the tail
    pre = int(0.02 * SR)
    out = np.empty_like(x)
    size = 1 << int(np.ceil(np.log2(len(x) + n_ir + pre)))
    for ch in range(2):
        ir = np.zeros(n_ir + pre, dtype=np.float32)
        ir[pre:] = rng.standard_normal(n_ir).astype(np.float32) * decay
        ir /= np.sqrt((ir ** 2).sum())
        y = np.fft.irfft(np.fft.rfft(x[:, ch], size) * np.fft.rfft(ir, size), size)[: len(x)]
        out[:, ch] = (1 - wet) * x[:, ch] + wet * y.astype(np.float32)
    return out


def _lowpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    """Gentle frequency-domain low-pass (2nd-order-like roll-off)."""
    size = 1 << int(np.ceil(np.log2(len(x))))
    freqs = np.fft.rfftfreq(size, 1 / SR)
    gain = 1.0 / (1.0 + (freqs / cutoff) ** 4)
    out = np.empty_like(x)
    for ch in range(x.shape[1]):
        out[:, ch] = np.fft.irfft(np.fft.rfft(x[:, ch], size) * gain, size)[: len(x)]
    return out


def render_music(duration: float, cfg: dict, seed: int = 0) -> np.ndarray:
    """Return stereo float32 music of exactly `duration` seconds, peak-normalised."""
    rng = np.random.default_rng(seed)
    n = int(round(duration * SR))
    key = _NOTES[cfg.get("key", "D")]
    bpm = float(cfg.get("bpm", 84))
    prog = cfg.get("progression") or [[0, "maj7"], [9, "min7"], [5, "maj7"], [7, "sus4"]]
    bars_per_chord = float(cfg.get("bars_per_chord", 2))
    bright = float(cfg.get("brightness", 0.55))
    chord_len = int(bars_per_chord * 4 * 60 / bpm * SR)
    fade = int(1.4 * SR)

    mix = np.zeros((n, 2), dtype=np.float32)
    bass = np.zeros((n, 2), dtype=np.float32)
    pluck = np.zeros((n, 2), dtype=np.float32)
    start, i = 0, 0
    while start < n:
        off, qual = prog[i % len(prog)]
        root = 48 + key + int(off)
        seg = min(chord_len + fade, n - start)
        env = _env(seg, fade, fade)
        for note in _voice_chord(root, qual):
            mix[start:start + seg] += _pad_note(_hz(note), seg, rng, bright) * env[:, None] * 0.22
        # soft sub bass on the root
        b = root - 12 if root - 12 >= 36 else root
        tb = np.arange(seg) / SR
        bass[start:start + seg] += (np.sin(2 * np.pi * _hz(b) * tb) * env * 0.30)[:, None]
        # optional arpeggio plucks on 8th notes
        if cfg.get("plucks"):
            step = int(60 / bpm / 2 * SR)
            tones = _voice_chord(root + 12, qual)
            pattern = cfg.get("pattern", [0, 2, 1, 3, 2, 1])
            for j, at in enumerate(range(0, min(chord_len, n - start), step)):
                if cfg.get("pluck_density", 0.75) < rng.random():
                    continue
                note = tones[pattern[j % len(pattern)] % len(tones)]
                ln = min(int(0.9 * SR), n - start - at)
                tp = np.arange(ln) / SR
                f = _hz(note)
                tone = (np.sin(2 * np.pi * f * tp) + 0.25 * np.sin(4 * np.pi * f * tp)) * np.exp(-tp / 0.22)
                tone *= _env(ln, int(0.004 * SR), int(0.05 * SR))
                pan = 0.5 + 0.35 * np.sin(j * 1.7)
                pluck[start + at:start + at + ln, 0] += tone * (1 - pan) * 0.16
                pluck[start + at:start + at + ln, 1] += tone * pan * 0.16
        start += chord_len
        i += 1

    out = _lowpass(mix, float(cfg.get("cutoff", 2600))) + bass + _lowpass(pluck, 5200)
    out = _reverb(out, float(cfg.get("reverb", 2.8)), float(cfg.get("wet", 0.35)), rng)
    out *= _env(n, int(1.0 * SR), int(2.2 * SR))[:, None]
    peak = float(np.abs(out).max()) or 1.0
    return (out / peak * 0.89).astype(np.float32)


def render_sfx(duration: float, cuts: list[float], cfg: dict, seed: int = 1) -> np.ndarray:
    """Soft air 'whooshes' that lead into each card change."""
    rng = np.random.default_rng(seed)
    n = int(round(duration * SR))
    out = np.zeros((n, 2), dtype=np.float32)
    ln = int(0.42 * SR)
    lo, hi = cfg.get("band", [500, 4200])
    for c in cuts:
        s = int((c - 0.30) * SR)
        if s < 0 or s + ln > n:
            continue
        noise = rng.standard_normal((ln, 2)).astype(np.float32)
        size = 1 << int(np.ceil(np.log2(ln)))
        f = np.fft.rfftfreq(size, 1 / SR)
        band = np.exp(-0.5 * ((np.log(f + 1) - np.log((lo * hi) ** 0.5)) / 0.55) ** 2)
        for ch in range(2):
            noise[:, ch] = np.fft.irfft(np.fft.rfft(noise[:, ch], size) * band, size)[:ln]
        x = np.linspace(0, 1, ln)
        env = (x ** 2.2) * np.exp(-((x - 0.72) / 0.16) ** 2) / 0.6
        pan = np.linspace(0.3, 0.7, ln) if rng.random() > 0.5 else np.linspace(0.7, 0.3, ln)
        noise[:, 0] *= env * (1 - pan)
        noise[:, 1] *= env * pan
        out[s:s + ln] += noise
    peak = float(np.abs(out).max())
    return (out / peak * 0.7).astype(np.float32) if peak > 0 else out


# --------------------------------------------------------------------------- sound design for the motion engine
def _bandnoise(rng: np.random.Generator, n: int, lo: float, hi: float) -> np.ndarray:
    size = 1 << int(np.ceil(np.log2(max(n, 2))))
    x = rng.standard_normal(size)
    f = np.fft.rfftfreq(size, 1 / SR)
    band = ((f >= lo) & (f <= hi)).astype(float)
    band = np.convolve(band, np.ones(9) / 9, mode="same")          # soft band edges
    return np.fft.irfft(np.fft.rfft(x) * band, size)[:n]


def _env(n: int, attack: float, decay: float) -> np.ndarray:
    t = np.arange(n) / SR
    return np.minimum(1.0, t / max(attack, 1e-4)) * np.exp(-t / max(decay, 1e-4))


def _sound(kind: str, length: float, rng: np.random.Generator) -> np.ndarray:
    """One mono sound effect, synthesised (original, no samples)."""
    if kind in ("whoosh", "whoosh_s"):
        n = int((0.42 if kind == "whoosh" else 0.30) * SR)
        x = np.linspace(0, 1, n)
        env = (x ** 2.2) * np.exp(-((x - 0.72) / 0.16) ** 2)
        return _bandnoise(rng, n, 500, 4200) * env * (1.0 if kind == "whoosh" else 0.55)
    if kind == "pop":
        n = int(0.09 * SR)
        t = np.arange(n) / SR
        f = 720 - 260 * (t / t[-1])
        s = np.sin(2 * np.pi * np.cumsum(f) / SR) * _env(n, 0.002, 0.03)
        return 0.55 * s + 0.15 * _bandnoise(rng, n, 2000, 7000) * _env(n, 0.0005, 0.004)
    if kind in ("impact", "stamp"):
        n = int(0.45 * SR)
        t = np.arange(n) / SR
        f = 85 * np.exp(-t * 6) + 42
        body = np.sin(2 * np.pi * np.cumsum(f) / SR) * _env(n, 0.003, 0.14)
        click = _bandnoise(rng, n, 400, 3500) * _env(n, 0.0008, 0.025 if kind == "impact" else 0.05)
        return 0.9 * body + 0.45 * click
    if kind == "swipe":
        n = int(0.2 * SR)
        x = np.linspace(0, 1, n)
        return _bandnoise(rng, n, 1800, 9000) * np.sin(np.pi * x) ** 2 * 0.35
    if kind == "hit":
        n = int(0.12 * SR)
        t = np.arange(n) / SR
        return 0.35 * np.sin(2 * np.pi * 190 * t) * _env(n, 0.001, 0.035)
    if kind in ("count", "type"):
        dur = max(0.3, min(float(length or 0.8), 3.0))
        n = int(dur * SR)
        out = np.zeros(n)
        tt = 0.0
        while tt < dur - 0.01:
            k = int(tt * SR)
            m = int(0.004 * SR)
            if k + m < n:
                lo, hi = (2500, 8000) if kind == "count" else (1500, 5500)
                gain = (0.30 if kind == "count" else rng.uniform(0.18, 0.34)) * (1 - 0.6 * tt / dur if kind == "count" else 1)
                out[k:k + m] += _bandnoise(rng, m, lo, hi) * _env(m, 0.0003, 0.0012) * gain
            tt += 0.055 if kind == "count" else rng.uniform(0.05, 0.11)
        return out
    if kind == "glitch":
        n = int(0.3 * SR)
        out = np.zeros(n)
        for _ in range(6):
            a = int(rng.uniform(0, 0.25) * SR)
            m = int(rng.uniform(0.015, 0.04) * SR)
            seg = np.sign(_bandnoise(rng, m, 200, 6000)) * 0.25        # crushed
            out[a:a + m] += seg[: max(0, min(m, n - a))]
        return out
    if kind == "tone":                      # a sorting blip: pitch follows the bar's height (len 0..1)
        n = int(0.11 * SR)
        f0 = 330 * 2 ** (2.2 * max(0.0, min(1.0, float(length or 0.5))))
        tt = np.arange(n) / SR
        return (np.sin(2 * np.pi * f0 * tt) + 0.3 * np.sin(4 * np.pi * f0 * tt)) * _env(n, 0.003, 0.05) * 0.5
    if kind == "click":                     # a UI tap
        n = int(0.03 * SR)
        return _bandnoise(rng, n, 2500, 7000) * _env(n, 0.0005, 0.008) * 0.8
    if kind == "ding":                      # a correct answer / done
        n = int(0.7 * SR)
        tt = np.arange(n) / SR
        return (np.sin(2 * np.pi * 1320 * tt) + 0.6 * np.sin(2 * np.pi * 1980 * tt)) * np.exp(-tt * 5) * 0.45
    if kind == "rise":
        dur = max(0.4, min(float(length or 0.8), 1.6))
        n = int(dur * SR)
        x = np.linspace(0, 1, n)
        return _bandnoise(rng, n, 300, 6000) * (x ** 2) * np.exp(-((x - 1) / 0.25) ** 2) * 0.4
    return np.zeros(1)


def render_sfx_events(duration: float, events: list[dict], cfg: dict, seed: int = 1) -> np.ndarray:
    """Sound effects on the motion engine's cues: whooshes on cuts, pops on entrances, ticks on counters,
    typing on text, thumps on stamps and impacts. Peak-normalised; the mixer sets the level."""
    rng = np.random.default_rng(seed)
    n = int(round(duration * SR))
    out = np.zeros((n, 2), dtype=np.float32)
    level = {"whoosh": 0.8, "whoosh_s": 0.6, "pop": 0.5, "impact": 1.0, "stamp": 0.9, "swipe": 0.45, "hit": 0.35,
             "count": 0.45, "type": 0.5, "glitch": 0.5, "rise": 0.45, "tone": 0.4, "click": 0.5, "ding": 0.55}
    for ev in events:
        kind = str(ev.get("kind", ""))
        if kind not in level:
            continue
        snd = _sound(kind, float(ev.get("len", 0) or 0), rng) * level[kind]
        lead = 0.30 if kind == "whoosh" else 0.22 if kind == "whoosh_s" else 0.0
        s = int((float(ev["t"]) - lead) * SR)
        if s < 0:
            snd, s = snd[-s:], 0
        e = min(n, s + len(snd))
        if e <= s:
            continue
        pan = rng.uniform(0.3, 0.7)
        out[s:e, 0] += (snd[: e - s] * (1 - pan) * 2).astype(np.float32)
        out[s:e, 1] += (snd[: e - s] * pan * 2).astype(np.float32)
    peak = float(np.abs(out).max())
    return (out / peak * 0.7).astype(np.float32) if peak > 0 else out
