"""Original background music and transition sounds, synthesised with numpy.

Nothing is sampled: pads are additive sine partials, plucks are decaying
harmonics, the reverb is convolution with a synthetic noise tail. Each video
gets its own key, progression, tempo and texture from its spec.
"""
from __future__ import annotations

import math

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


# --------------------------------------------------------------------------- music v3 (Phase 3): a groove on the beat grid
# Same spirit as above (nothing sampled, all synthesised), plus a light rhythm section on the video's own
# beat grid, so every scene cut lands on the music. Helper names are new on purpose: the classic
# renderer above is kept exactly as it was for AUDIO=classic.
def _fade_env(n: int, a: int, r: int) -> np.ndarray:
    """Sample-count fade in/out (raised cosine)."""
    e = np.ones(n, dtype=np.float32)
    a, r = min(a, n // 2), min(r, n // 2)
    if a:
        e[:a] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, a))
    if r:
        e[-r:] = 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, r))
    return e


def _decay(n: int, attack: float, tau: float) -> np.ndarray:
    t = np.arange(n) / SR
    return (np.minimum(1.0, t / max(attack, 1e-4)) * np.exp(-t / max(tau, 1e-4))).astype(np.float32)


def _add(buf: np.ndarray, at: float, snd: np.ndarray, gain: float, pan: float = 0.5) -> None:
    """Mix a mono sound into a stereo buffer at time `at` (seconds); clipped to the buffer."""
    s = int(round(at * SR))
    if s >= len(buf) or s + len(snd) <= 0:
        return
    a = max(0, -s)
    e = min(len(buf), s + len(snd))
    seg = snd[a: a + (e - max(s, 0))] * gain
    buf[max(s, 0):e, 0] += seg * (1 - pan) * 2 * 0.5 ** 0.5
    buf[max(s, 0):e, 1] += seg * pan * 2 * 0.5 ** 0.5


def _kick3(rng: np.random.Generator) -> np.ndarray:
    n = int(0.34 * SR)
    t = np.arange(n) / SR
    f = 46 + 110 * np.exp(-t * 30)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 7.5)
    click = _bandnoise(rng, n, 1500, 6000) * np.exp(-t * 420) * 0.12
    return (body * 0.9 + click).astype(np.float32)


def _hat3(rng: np.random.Generator, open_: bool = False) -> np.ndarray:
    n = int((0.16 if open_ else 0.05) * SR)
    return (_bandnoise(rng, n, 6500, 14000) * _decay(n, 0.0004, 0.045 if open_ else 0.011)).astype(np.float32)


def _clap3(rng: np.random.Generator) -> np.ndarray:
    n = int(0.24 * SR)
    t = np.arange(n) / SR
    noise = _bandnoise(rng, n, 900, 3400)
    env = sum(np.where(t >= d, np.exp(-(t - d) * 260), 0) for d in (0.0, 0.011, 0.023)) + 0.45 * np.exp(-t * 19) * (t >= 0.023)
    return (noise * env * 0.6).astype(np.float32)


def _tick3() -> np.ndarray:
    n = int(0.03 * SR)
    t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 2800 * t) * np.exp(-t * 190)).astype(np.float32)


def _bass3(freq: float, length: float, pump: bool = False) -> np.ndarray:
    n = max(16, int(length * SR))
    t = np.arange(n) / SR
    tone = np.sin(2 * np.pi * freq * t) + 0.22 * np.sin(4 * np.pi * freq * t) + 0.08 * np.sin(6 * np.pi * freq * t)
    env = np.minimum(1.0, t / 0.006) * (0.55 + 0.45 * np.exp(-t / 0.18))
    if pump:                                  # the classic side-chain "pump": ducks right after each kick
        env *= 0.35 + 0.65 * np.minimum(1.0, t / 0.11)
    return (tone * env * _fade_env(n, 0, int(0.02 * SR))).astype(np.float32)


def _pluck3(freq: float) -> np.ndarray:
    n = int(0.8 * SR)
    t = np.arange(n) / SR
    tone = (np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(4 * np.pi * freq * t)) * np.exp(-t / 0.2)
    return (tone * _fade_env(n, int(0.004 * SR), int(0.05 * SR))).astype(np.float32)


def _riser3(rng: np.random.Generator, length: float) -> np.ndarray:
    n = max(16, int(length * SR))
    x = np.linspace(0, 1, n)
    lo = _bandnoise(rng, n, 400, 2500) * (1 - x)
    hi = _bandnoise(rng, n, 2500, 9000) * x
    return ((lo + hi) * x ** 2.4 * 0.55).astype(np.float32)


def _highpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    size = 1 << int(np.ceil(np.log2(len(x))))
    f = np.fft.rfftfreq(size, 1 / SR)
    gain = 1.0 / (1.0 + (cutoff / np.maximum(f, 1e-3)) ** 4)
    out = np.empty_like(x)
    for ch in range(x.shape[1]):
        out[:, ch] = np.fft.irfft(np.fft.rfft(x[:, ch], size) * gain, size)[: len(x)]
    return out


def render_music_v3(duration: float, mood: dict, grid: dict, seed: int = 0, drop: float | None = None,
                    voice_end: float | None = None) -> np.ndarray:
    """Stereo float32 music of exactly `duration` s on the video's beat grid (grid: bpm, beat, beat0).

    Pads + bass + a light rhythm section (kick, clap, hats or ticks, plucks), chosen by the mood. The
    groove starts on the first frame, steps back for one bar before `drop` (the answer to the hook's
    question) with a riser into it, and stops after the voice ends while the pads ring out."""
    rng = np.random.default_rng(seed)
    n = int(round(duration * SR))
    beat, b0 = float(grid["beat"]), float(grid["beat0"])
    e8, bar = beat / 2, 4 * beat
    key = _NOTES.get(str(mood.get("key", "D")), 2)
    prog = mood.get("progression") or [[0, "maj7"], [9, "min7"], [5, "maj7"], [7, "sus4"]]
    pads = np.zeros((n, 2), np.float32)
    bass = np.zeros((n, 2), np.float32)
    drums = np.zeros((n, 2), np.float32)
    plucks = np.zeros((n, 2), np.float32)
    kick, clap, hat, ohat, tick = _kick3(rng), _clap3(rng), _hat3(rng), _hat3(rng, True), _tick3()
    stop = (voice_end + 0.05) if voice_end else duration - 0.4
    quiet = (drop - bar, drop) if drop and drop - bar > 1.0 else None

    def drums_on(t: float) -> bool:
        return t < stop and not (quiet and quiet[0] - 1e-6 <= t < quiet[1] - 1e-6)

    j = 0
    while b0 + j * bar < duration:
        bs = b0 + j * bar
        off, qual = prog[(j // 2) % len(prog)]
        root = 48 + key + int(off)
        if j % 2 == 0:                        # pads: one chord per two bars, overlapping crossfades
            seg_t0 = max(0.0, bs)
            seg_n = min(n, int(round((bs + 2 * bar + 0.5) * SR))) - int(round(seg_t0 * SR))
            if seg_n > 32:
                s0 = int(round(seg_t0 * SR))
                env = _fade_env(seg_n, int((0.25 if bs <= 0.05 else 0.5) * SR), int(0.5 * SR))
                for note in _voice_chord(root, qual):
                    pads[s0:s0 + seg_n] += _pad_note(_hz(note), seg_n, rng, float(mood.get("bright", 0.55))) * env[:, None] * 0.2
        bnote = root - 12 if root - 12 >= 33 else root
        tones = _voice_chord(root + 12, qual)
        pattern = mood.get("pattern") or [0, 2, 1, 3]
        for q in range(4):
            tq = bs + q * beat
            for half in (0, 1):
                t = tq + half * e8
                if t < -0.02 or t >= duration:
                    continue
                on = drums_on(t)
                # kick / clap on the beats
                if half == 0 and on:
                    k = mood.get("kick", "half")
                    if k == "four" or (k == "half" and q in (0, 2)) or (k == "sparse" and q == 0):
                        _add(drums, t, kick, 0.55)
                    if mood.get("clap") and q in (1, 3):
                        _add(drums, t, clap, 0.2, 0.55)
                # hats / ticks
                hats = mood.get("hats", "off")
                if on and hats == "off" and half == 1:
                    _add(drums, t, ohat if (q == 3 and j % 2 == 1) else hat, 0.075, 0.62)
                elif on and hats == "eighths":
                    _add(drums, t, hat, 0.06 if half else 0.035, 0.6)
                elif on and hats == "sixteenths":
                    for s16 in (0, 1):
                        _add(drums, t + s16 * e8 / 2, hat, (0.05 if half else 0.03) * (1.0 if s16 == 0 else 0.6), 0.62)
                if on and mood.get("tick"):
                    _add(drums, t, tick, 0.05 if half == 0 else 0.03, 0.7)
                # bass
                style = mood.get("bass", "root4")
                if t < stop + beat:
                    if style == "root4" and half == 0:
                        _add(bass, t, _bass3(_hz(bnote), beat * 0.92), 0.32)
                    elif style == "root8":
                        _add(bass, t, _bass3(_hz(bnote + (12 if (half and q % 2) else 0)), e8 * 0.85), 0.28)
                    elif style == "pulse8":
                        _add(bass, t, _bass3(_hz(bnote), e8 * 0.7, pump=True), 0.3)
                # plucks on the eighths (a few left out, so it breathes)
                if mood.get("plucks") and t < stop and rng.random() < 0.78:
                    idx = pattern[(q * 2 + half) % len(pattern)] % len(tones)
                    _add(plucks, t, _pluck3(_hz(tones[idx])), 0.13, 0.5 + 0.32 * math.sin((q * 2 + half) * 1.7 + j))
        j += 1
    if quiet:                                  # tension into the payoff: a riser, then a low boom on arrival
        _add(drums, quiet[0], _riser3(rng, bar), 0.35)
        boom = np.sin(2 * np.pi * 52 * np.arange(int(0.9 * SR)) / SR) * _decay(int(0.9 * SR), 0.004, 0.32)
        _add(drums, drop, boom.astype(np.float32), 0.5)
    tonal = _lowpass(pads, float(mood.get("cutoff", 2600))) + _lowpass(plucks, 5200)
    tonal = _reverb(tonal, float(mood.get("reverb", 2.6)), float(mood.get("wet", 0.33)), rng)
    room = _reverb(drums, 0.5, 0.12, rng)
    out = tonal + _lowpass(bass, 520) + room
    out = _highpass(out, 32)
    out = np.tanh(out * 1.2) / 1.2             # gentle glue
    out *= _fade_env(n, int(0.008 * SR), int(0.6 * SR))[:, None]
    peak = float(np.abs(out).max()) or 1.0
    return (out / peak * 0.89).astype(np.float32)


# --------------------------------------------------------------------------- v3 sound effects
BADGES = ("stamp", "gear", "alarm", "phone", "ticker")


def _sound_v3(kind: str, rng: np.random.Generator) -> np.ndarray | None:
    """Sounds added in Phase 3: re-frames (camera punch-ins) and each series' badge sting."""
    t = lambda sec: np.arange(int(sec * SR)) / SR  # noqa: E731
    if kind == "reframe":                     # a soft low thump under the punch-in
        tt = t(0.18)
        f = 62 + 40 * np.exp(-tt * 40)
        return (np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt * 22) * 0.8
                + _bandnoise(rng, len(tt), 1200, 4000) * np.exp(-tt * 300) * 0.08)
    if kind == "badge_stamp":                 # myth vs fact: a two-note "ding-dong"
        out = np.zeros(int(0.75 * SR))
        for at, f in ((0.0, 1318.5), (0.16, 1046.5)):
            tt = t(0.6)
            tone = (np.sin(2 * np.pi * f * tt) + 0.4 * np.sin(2 * np.pi * 2.76 * f * tt) * np.exp(-tt * 9)) * np.exp(-tt * 5.5)
            s = int(at * SR)
            out[s:s + len(tt)] += tone[: len(out) - s] * 0.45
        return out
    if kind == "badge_gear":                  # how it works: three mechanical ticks and a soft chime
        out = np.zeros(int(0.7 * SR))
        for k, at in enumerate((0.0, 0.08, 0.16)):
            m = int(0.012 * SR)
            s = int(at * SR)
            out[s:s + m] += _bandnoise(rng, m, 2500, 7000) * np.exp(-np.arange(m) / SR * 500) * (0.5 + 0.2 * k)
        tt = t(0.45)
        s = int(0.24 * SR)
        out[s:s + len(tt)] += (np.sin(2 * np.pi * 1568 * tt) * np.exp(-tt * 7) * 0.35)[: len(out) - s]
        return out
    if kind == "badge_alarm":                 # scam alert: two short, soft-edged warning beeps
        out = np.zeros(int(0.36 * SR))
        for at in (0.0, 0.17):
            tt = t(0.1)
            sq = np.tanh(3 * np.sin(2 * np.pi * 880 * tt)) * _fade_env(len(tt), int(0.004 * SR), int(0.02 * SR))
            s = int(at * SR)
            out[s:s + len(tt)] += sq * 0.32
        return out
    if kind == "badge_phone":                 # tech you use daily: a short, generic two-tone chime
        out = np.zeros(int(0.6 * SR))
        for at, f in ((0.0, 1567.98), (0.11, 2349.32)):
            tt = t(0.45)
            s = int(at * SR)
            out[s:s + len(tt)] += (np.sin(2 * np.pi * f * tt) * np.exp(-tt * 8) * 0.35)[: len(out) - s]
        return out
    if kind == "badge_ticker":                # ai news explained: three rising news-ticker blips
        out = np.zeros(int(0.42 * SR))
        for k, f in enumerate((1046.5, 1318.5, 1568.0)):
            tt = t(0.07)
            s = int(k * 0.085 * SR)
            out[s:s + len(tt)] += np.sin(2 * np.pi * f * tt) * _fade_env(len(tt), int(0.003 * SR), int(0.03 * SR)) * 0.3
        return out
    return None


LEVELS_V3 = {"reframe": 0.32, **{f"badge_{b}": 0.6 for b in BADGES}}


def render_sfx_events_v3(duration: float, events: list[dict], cfg: dict, seed: int = 1) -> np.ndarray:
    """Phase 3: everything render_sfx_events does, plus re-frame thumps and the series badge sting."""
    base = render_sfx_events(duration, [e for e in events if e.get("kind") not in LEVELS_V3], cfg, seed)
    rng = np.random.default_rng(seed + 7)
    n = int(round(duration * SR))
    extra = np.zeros((n, 2), dtype=np.float32)
    for ev in events:
        kind = str(ev.get("kind", ""))
        if kind not in LEVELS_V3:
            continue
        snd = _sound_v3(kind, rng)
        if snd is None:
            continue
        _add(extra, float(ev["t"]), (snd * LEVELS_V3[kind]).astype(np.float32), 1.0, 0.5)
    # render_sfx_events peak-normalises to 0.7; keep the new sounds in the same scale
    out = base + extra * 0.7
    peak = float(np.abs(out).max())
    return (out / peak * 0.7).astype(np.float32) if peak > 0.7 else out.astype(np.float32)
