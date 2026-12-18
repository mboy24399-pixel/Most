"""Text-to-speech engines with a fallback chain: Kokoro-82M -> Piper -> edge-tts.

Every engine returns mono float32 audio and, when it can, per-word timings.
"""
from __future__ import annotations

import asyncio
import io
import os
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

from .align import WordTime, map_phoneme_timings
from .util import MODELS, log, retry, run

KOKORO_DIR = MODELS / "kokoro"
KOKORO_RELEASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
KOKORO_FILES = {  # file -> minimum plausible size in bytes
    "kokoro-v1.0.onnx": 300_000_000,
    "voices-v1.0.bin": 25_000_000,
}
KOKORO_FALLBACK_MODELS = ["kokoro-v1.0.fp16.onnx", "kokoro-v1.0.int8.onnx"]

PIPER_VOICES = {"af": "en_US-lessac-high", "am": "en_US-ryan-high",
                "bf": "en_GB-cori-high", "bm": "en_GB-northern_english_male-medium"}
EDGE_VOICES = {"af": "en-US-AriaNeural", "am": "en-US-GuyNeural",
               "bf": "en-GB-SoniaNeural", "bm": "en-GB-RyanNeural"}


@dataclass
class Synth:
    audio: np.ndarray          # mono float32
    sr: int
    words: list[WordTime] | None
    engine: str


class EngineUnavailable(RuntimeError):
    pass


def _download(url: str, dest: Path, min_size: int) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    run(["curl", "-fL", "--retry", "3", "--retry-delay", "3", "-sS", "-o", part, url], timeout=1800)
    if part.stat().st_size < min_size:
        raise RuntimeError(f"{dest.name}: download too small ({part.stat().st_size} bytes)")
    part.replace(dest)


def ensure_kokoro() -> Path:
    """Make sure a Kokoro model + voices exist, then expose its duration tensor."""
    voices = KOKORO_DIR / "voices-v1.0.bin"
    if not voices.exists():
        retry(lambda: _download(f"{KOKORO_RELEASE}/voices-v1.0.bin", voices, KOKORO_FILES["voices-v1.0.bin"]),
              what="download kokoro voices")
    model = KOKORO_DIR / "kokoro-v1.0.onnx"
    if not model.exists():
        try:
            retry(lambda: _download(f"{KOKORO_RELEASE}/kokoro-v1.0.onnx", model, KOKORO_FILES["kokoro-v1.0.onnx"]),
                  what="download kokoro model")
        except Exception:  # noqa: BLE001 - try the smaller quantised exports next
            for name in KOKORO_FALLBACK_MODELS:
                alt = KOKORO_DIR / name
                try:
                    retry(lambda: _download(f"{KOKORO_RELEASE}/{name}", alt, 50_000_000), what=f"download {name}")
                    model = alt
                    log.warning(f"FALLBACK: using {name} instead of the fp32 Kokoro model")
                    break
                except Exception:  # noqa: BLE001
                    continue
            else:
                raise
    timed = model.with_name(model.stem + ".timed.onnx")
    if not timed.exists():
        _expose_durations(model, timed)
    return timed


def _expose_durations(src: Path, dst: Path) -> None:
    """Add the duration predictor's rounded output as a graph output named `duration`.

    kokoro-onnx reports per-phoneme timings for exports that have this output;
    the v1.0 release export computes the tensor but does not expose it.
    """
    import onnx

    m = onnx.load(str(src))
    target = None
    consumers: dict[str, list] = {}
    for node in m.graph.node:
        for i in node.input:
            consumers.setdefault(i, []).append(node)
    rounds = [n for n in m.graph.node if n.op_type == "Round"]
    if len(rounds) == 1:
        t = rounds[0].output[0]
        # Round -> Clip(min=1) -> Cast(int64) -> Gather(batch 0): the per-token frame counts
        for op in ("Clip", "Cast", "Gather"):
            nxt = [n for n in consumers.get(t, []) if n.op_type == op]
            if not nxt:
                break
            t = nxt[0].output[0]
        target = t if t.endswith("Gather_output_0") else None
    if target is None:
        raise RuntimeError("could not locate the duration tensor in the Kokoro graph")
    m.graph.node.append(onnx.helper.make_node("Identity", [target], ["duration"], name="expose_duration"))
    m.graph.output.append(onnx.helper.make_tensor_value_info("duration", onnx.TensorProto.INT64, ["n_tokens"]))
    tmp = dst.with_suffix(".tmp")
    onnx.save(m, str(tmp))
    tmp.replace(dst)
    log.info(f"patched Kokoro graph to expose durations -> {dst.name}")


class KokoroEngine:
    name = "kokoro"

    def __init__(self) -> None:
        try:
            from kokoro_onnx import Kokoro
            path = ensure_kokoro()
            self.k = Kokoro(str(path), str(KOKORO_DIR / "voices-v1.0.bin"))
        except Exception as e:  # noqa: BLE001
            raise EngineUnavailable(f"kokoro: {e}") from e

    def _voice(self, spec: str):
        """'af_heart' or a blend like 'am_michael:0.7,am_fenrir:0.3'."""
        if ":" not in spec:
            return spec
        parts = [p.split(":") for p in spec.split(",")]
        total = sum(float(w) for _, w in parts)
        return sum(self.k.get_voice_style(n) * (float(w) / total) for n, w in parts)

    def synth(self, text: str, voice: str, speed: float, lang: str) -> Synth:
        audio, sr, tim = self.k.create_timed(text, self._voice(voice), speed=speed, lang=lang,
                                             continuous=True, sentence_pause=0.22, clause_pause=0.12)
        words = text.split()
        wt = map_phoneme_timings(words, tim, lambda w: self.k.tokenizer.phonemize(w, lang)) if tim else None
        return Synth(np.asarray(audio, dtype=np.float32), sr, wt, self.name)


class PiperEngine:
    name = "piper"

    def __init__(self) -> None:
        self.dir = MODELS / "piper"
        try:
            run([sys.executable, "-m", "piper", "--help"], quiet=True)
        except Exception as e:  # noqa: BLE001
            raise EngineUnavailable(f"piper: not installed ({e})") from e

    def _model(self, voice: str) -> str:
        name = PIPER_VOICES.get(voice[:2], PIPER_VOICES["af"])
        if not (self.dir / f"{name}.onnx").exists():
            try:
                retry(lambda: run([sys.executable, "-m", "piper.download_voices", name, "--data-dir", self.dir], timeout=600),
                      what=f"download piper voice {name}")
            except Exception as e:  # noqa: BLE001
                raise EngineUnavailable(f"piper voice {name} unavailable: {e}") from e
        return name

    def synth(self, text: str, voice: str, speed: float, lang: str) -> Synth:
        name = self._model(voice)
        with tempfile.TemporaryDirectory() as td:
            src, out = Path(td) / "in.txt", Path(td) / "out.wav"
            src.write_text(text)
            run([sys.executable, "-m", "piper", "-m", name, "--data-dir", self.dir, "-i", src, "-f", out,
                 "--length-scale", f"{1 / speed:.3f}"], timeout=600)
            audio, sr = sf.read(out, dtype="float32")
        return Synth(audio if audio.ndim == 1 else audio.mean(1), sr, None, self.name)


class EdgeEngine:
    """Microsoft Edge online voices: a third-party cloud service, used only as the last fallback."""
    name = "edge-tts"

    def __init__(self) -> None:
        try:
            import edge_tts  # noqa: F401
        except ImportError as e:
            raise EngineUnavailable("edge-tts not installed") from e

    def synth(self, text: str, voice: str, speed: float, lang: str) -> Synth:
        import edge_tts

        name = EDGE_VOICES.get(voice[:2], EDGE_VOICES["af"])
        rate = f"{round((speed - 1) * 100):+d}%"

        async def go():
            comm = edge_tts.Communicate(text, name, rate=rate, boundary="WordBoundary",
                                        proxy=os.environ.get("HTTPS_PROXY") or None)
            audio, words = bytearray(), []
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    audio += chunk["data"]
                elif chunk["type"] == "WordBoundary":
                    s = chunk["offset"] / 1e7
                    words.append(WordTime(chunk["text"], s, s + chunk["duration"] / 1e7))
            return bytes(audio), words

        mp3, bounds = asyncio.run(go())
        if not mp3:
            raise RuntimeError("edge-tts returned no audio")
        wav = run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-ac", "1", "-ar", "24000", "-f", "wav", "pipe:1"],
                  input=mp3, quiet=True).stdout
        audio, sr = sf.read(io.BytesIO(wav), dtype="float32")
        from .align import align_asr
        words = align_asr(text.split(), bounds)[0] if bounds else None
        return Synth(audio, sr, words, self.name)


ENGINES = {"kokoro": KokoroEngine, "piper": PiperEngine, "edge-tts": EdgeEngine}


def engine_chain(preferred: str = "kokoro") -> list[str]:
    """Kokoro first. edge-tts (an unofficial client of an online service) only when TTS_EDGE=on."""
    order = ["kokoro", "piper"] + (["edge-tts"] if os.environ.get("TTS_EDGE", "off").lower() in ("1", "on", "yes") else [])
    if preferred in order:
        order.remove(preferred)
        order.insert(0, preferred)
    return order
