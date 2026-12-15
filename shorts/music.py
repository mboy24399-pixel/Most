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
