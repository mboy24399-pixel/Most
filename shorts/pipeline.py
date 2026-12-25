"""Produce one finished video from a spec, stage by stage, with caching and a QA gate."""
from __future__ import annotations

import os
import re
import shutil
import time
import zlib
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import soundfile as sf

from . import align, assemble, audio, broll, captions, motion, music, qa, tts, variety, visuals
from .spec import Spec, load_spec, norm
from .util import (OUTPUT, ROOT, Stage, W, WORK, file_digest, log, read_json, write_json)

LEAD, TAIL = 0.12, 0.7
CARD_LEAD = 0.12          # cards switch slightly before their beat's first word


def _code(*mods) -> list[str]:
    return [file_digest(Path(m.__file__)) for m in mods]


@dataclass
class Result:
    slug: str
    status: str = "failed"
    mp4: Path | None = None
    txt: Path | None = None
    duration: float = 0.0
    size_mb: float = 0.0
    engines: dict = field(default_factory=dict)
    fallbacks: list[str] = field(default_factory=list)
    audit: dict | None = None
    interrupts: list | None = None
    audio: dict | None = None
    qa: dict = field(default_factory=dict)
    error: str = ""
    world: dict | None = None             # Phase 5: the 3D world the video was rendered in (None: 2D)


# --------------------------------------------------------------------------- voice + timing
def _fade(x: np.ndarray, sr: int, ms: float = 8) -> np.ndarray:
    n = min(len(x) // 2, int(sr * ms / 1000))
    if n:
        x = x.copy()
        x[:n] *= np.linspace(0, 1, n, dtype=np.float32)
        x[-n:] *= np.linspace(1, 0, n, dtype=np.float32)
    return x


def stage_voice(spec: Spec, wd: Path, speed: float, res: Result, v3: bool | None = None) -> dict:
    gap = float(spec.style.get("beat_gap", 0.34))
    timing_mode = os.environ.get("TIMING_ENGINE", "auto")
    whisper_model = os.environ.get("WHISPER_MODEL", "base.en")
    v3 = audio.enabled() if v3 is None else v3   # Phase 3 pacing: trimmed beats, story-aware pauses and speeds
    gaps, speeds = audio.pacing(spec) if v3 else ([gap] * (len(spec.beats) - 1), [1.0] * len(spec.beats))
    lead = audio.LEAD if v3 else LEAD
    st = Stage(wd, "voice", {"beats": [b.tts_text for b in spec.beats], "voice": spec.voice, "speed": speed,
                             "gap": gap, "timing": timing_mode, "whisper": whisper_model,
                             "pacing": [gaps, speeds, lead] if v3 else None,
                             "code": _code(tts, align, audio) if v3 else _code(tts, align)})
    if st.done("voice.wav", "timing.json"):
        log.info(f"[{spec.slug}] voice: cached ({st.info().get('engine')}, timing: {st.info().get('timing_source')})")
        res.fallbacks += st.info().get("fallbacks", [])
        return read_json(st.path("timing.json"))
    st.begin()
    vname, lang = spec.voice.get("name", "af_heart"), spec.voice.get("lang", "en-us")
    synths, engine, notes = None, None, []
    for name in tts.engine_chain(spec.voice.get("engine", "kokoro")):
        try:
            eng = tts.ENGINES[name]()
            t0 = time.time()
            synths = [eng.synth(b.tts_text, vname, speed * k, lang) for b, k in zip(spec.beats, speeds)]
            engine = name
            log.info(f"[{spec.slug}] voice: {name} ({vname}, speed {speed:.2f}) in {time.time() - t0:.1f}s")
            break
        except Exception as e:  # noqa: BLE001 - next engine in the chain
            msg = f"TTS {name} unavailable -> next engine ({str(e).splitlines()[0][:160]})"
            log.warning(f"[{spec.slug}] FALLBACK: {msg}")
            notes.append(msg)
    if synths is None:
        raise RuntimeError("all TTS engines failed: " + " | ".join(notes))
    sr = synths[0].sr
    parts, beats, words = [np.zeros(int(lead * sr), np.float32)], [], []
    cur = lead
    for bi, (b, s) in enumerate(zip(spec.beats, synths)):
        clip = _fade(s.audio.astype(np.float32), sr)
        cut = 0.0
        if v3:                               # the engine's own silence out; the planned pause goes in instead
            clip, cut = audio.trim(clip, sr)
        spoken = b.tts_text.split()
        if s.words and len(s.words) == len(spoken):
            wt, src = s.words, f"{engine}-durations"
        else:
            wt, src = align.proportional(spoken, clip, sr), "proportional"
        dur = len(clip) / sr
        for w in wt:
            ws, we = max(0.0, w.start - cut), min(dur, max(0.0, w.end - cut))
            words.append({"word": w.word, "start": round(cur + ws, 3), "end": round(cur + max(we, ws + 0.02), 3), "beat": bi,
                          "src": src})
        beats.append({"start": round(cur, 3), "end": round(cur + dur, 3)})
        parts.append(clip)
        cur += dur
        if bi < len(spec.beats) - 1:
            parts.append(np.zeros(int(gaps[bi] * sr), np.float32))
            cur += int(gaps[bi] * sr) / sr
    parts.append(np.zeros(int(TAIL * sr), np.float32))
    voice = np.concatenate(parts)
    peak = float(np.abs(voice).max()) or 1.0
    voice = voice / peak * 0.89
    sf.write(st.path("voice.wav"), voice, sr, subtype="PCM_16")
    duration = len(voice) / sr

    timing_source = words[0]["src"] if words else "none"
    whisper_note: dict = {}
    want_whisper = timing_mode == "whisper" or (timing_mode == "auto" and timing_source == "proportional")
    ok, why = align.whisper_available(whisper_model)
    if ok:
        try:
            all_spoken = [w["word"] for w in words]
            asr = align.whisper_words(st.path("voice.wav"), whisper_model, " ".join(all_spoken))
            aligned, ratio = align.align_asr(all_spoken, asr)
            if ratio < 0.8:                  # a second listen without the prompt, voice-activity split
                asr2 = align.whisper_words(st.path("voice.wav"), whisper_model, "", vad=True)
                aligned2, ratio2 = align.align_asr(all_spoken, asr2)
                log.info(f"[{spec.slug}] faster-whisper: {ratio:.0%} with the script as prompt, {ratio2:.0%} without; "
                         f"heard: {' '.join(w.word for w in (asr2 if ratio2 > ratio else asr))[:160]}")
                if ratio2 > ratio:
                    asr, aligned, ratio = asr2, aligned2, ratio2
            whisper_note = {"model": whisper_model, "word_match": round(ratio, 3),
                            "transcript": " ".join(w.word for w in asr)[:600]}
            if want_whisper:
                for w, a in zip(words, aligned):
                    w["start"], w["end"], w["src"] = round(a.start, 3), round(a.end, 3), "faster-whisper"
                timing_source = "faster-whisper"
            log.info(f"[{spec.slug}] faster-whisper check: {ratio:.0%} of script words recognised")
        except Exception as e:  # noqa: BLE001
            whisper_note = {"error": str(e)[:200]}
    else:
        whisper_note = {"unavailable": why}
        msg = f"faster-whisper model unavailable ({why[:120]}); word timing from {timing_source}"
        log.warning(f"[{spec.slug}] FALLBACK: {msg}")
        notes.append(msg)
    data = {"engine": engine, "voice": vname, "speed": speed, "timing_source": timing_source,
            "duration": round(duration, 3), "beats": beats, "words": words, "whisper": whisper_note,
            "pacing": {"gaps": gaps, "speeds": speeds, "lead": lead, "v3": v3}}
    write_json(st.path("timing.json"), data)
    st.finish(engine=engine, timing_source=timing_source, fallbacks=notes)
    res.fallbacks += notes
    return data


def attach_times(spec: Spec, timing: dict) -> list[dict]:
    """Spread word timings onto caption tokens (a token may span several spoken words)."""
    words = timing["words"]
    out, k = [], 0
    for b in spec.beats:
        for t in b.tokens:
            span = words[k:k + len(t.spoken)]
            k += len(t.spoken)
            out.append({"display": t.display, "start": span[0]["start"], "end": span[-1]["end"],
                        "beat": t.beat, "emphasis": t.emphasis})
    if k != len(words):
        raise RuntimeError(f"token/word mismatch: {k} spoken tokens vs {len(words)} timed words")
    return out


# --------------------------------------------------------------------------- other stages
def card_spans(timing: dict) -> list[tuple[float, float]]:
    beats = timing["beats"]
    starts = [0.0] + [max(0.0, b["start"] - CARD_LEAD) for b in beats[1:]]
    ends = starts[1:] + [timing["duration"]]
    return list(zip(starts, ends))


def beat_cues(timing: dict, spans: list[tuple[float, float]]) -> list[list[tuple[str, float]]]:
    """Per beat: (normalised word, time relative to the beat's card span) for cue-timed animation."""
    return [[(norm(w["word"]), round(w["start"] - t0, 3)) for w in timing["words"] if w["beat"] == bi]
            for bi, (t0, _) in enumerate(spans)]


def stage_broll(spec: Spec, wd: Path, spans: list[tuple[float, float]], res: Result) -> dict:
    """Optional real footage (Pexels) behind the beats whose script asks for it; {} when off."""
    raw_beats = spec.raw.get("beats", [])
    wanted = {i: str(rb.get("broll", "")).strip() for i, rb in enumerate(raw_beats) if str(rb.get("broll", "")).strip()}
    if not wanted or not broll.configured():
        return {}
    wanted = dict(list(wanted.items())[:2])
    st = Stage(wd, "broll", {"q": wanted, "spans": [spans[i] for i in wanted], "code": _code(broll)})
    if st.done("broll.json"):
        return {int(k): v for k, v in read_json(st.path("broll.json")).items()}
    st.begin()
    out: dict = {}
    for i, q in wanted.items():
        seconds = spans[i][1] - spans[i][0] + 0.6
        try:
            got = broll.fetch(q, seconds, st.path(f"b{i}"), seed=zlib.crc32(f"{spec.slug}{i}".encode()))
        except Exception as e:  # noqa: BLE001 - footage is optional
            msg = f"b-roll '{q}' unavailable ({str(e).splitlines()[0][:120]})"
            log.warning(f"[{spec.slug}] FALLBACK: {msg}")
            res.fallbacks.append(msg)
            got = None
        if got:
            out[i] = got
    write_json(st.path("broll.json"), {str(k): v for k, v in out.items()})
    st.finish(clips=len(out))
    if out:
        log.info(f"[{spec.slug}] b-roll: {len(out)} clip(s) from Pexels: {', '.join(v['credit'] for v in out.values())}")
    return out


def stage_events(spec: Spec, wd: Path, tl: dict) -> list[dict]:
    st = Stage(wd, "events", {"tl": tl, "code": motion.code_digest()})
    if st.done("events.json"):
        return read_json(st.path("events.json"))
    st.begin()
    ev = motion.events(tl)
    write_json(st.path("events.json"), ev)
    st.finish(events=len(ev))
    log.info(f"[{spec.slug}] motion: {len(ev)} sound cues from the animation")
    return ev


def stage_audit(spec: Spec, wd: Path, tl: dict, res: Result) -> dict:
    """QA gate before any frame is rendered: every text readable, inside the frame and clear of Facebook's
    buttons; problem beats get simpler cards (cached by timeline + engine code)."""
    st = Stage(wd, "audit", {"tl": tl, "code": motion.code_digest()})
    if st.done("timeline.json", "audit.json"):
        log.info(f"[{spec.slug}] text audit: cached")
        notes = read_json(st.path("audit.json"))["notes"]
    else:
        st.begin()
        t0 = time.time()
        tl, notes = motion.ensure_readable(tl)
        write_json(st.path("timeline.json"), tl)
        write_json(st.path("audit.json"), {"notes": notes})
        st.finish(seconds=round(time.time() - t0, 1), fixes=len(notes))
        log.info(f"[{spec.slug}] text audit: {'all text readable' if not notes else f'{len(notes)} beat(s) simplified'} "
                 f"({time.time() - t0:.1f}s)")
    res.fallbacks += notes
    res.audit = {"passed": True, "fixes": notes}
    return read_json(st.path("timeline.json"))


def stage_captions(spec: Spec, wd: Path, tokens: list[dict], timing: dict) -> Path:
    style, theme = spec.style.get("captions", {}), spec.style["theme"]
    st = Stage(wd, "captions", {"tokens": tokens, "style": style, "theme": theme, "dur": timing["duration"],
                                "code": _code(captions)})
    if not st.done("captions.ass"):
        st.begin()
        n = captions.build_ass(tokens, style, theme, timing["duration"], st.path("captions.ass"))
        st.finish(events=n)
        log.info(f"[{spec.slug}] captions: {n} events ({style.get('mode', 'box')} style)")
    else:
        log.info(f"[{spec.slug}] captions: cached")
    return st.path("captions.ass")


def stage_music(spec: Spec, wd: Path, timing: dict, events: list[dict] | None = None,
                plan: dict | None = None) -> tuple[Path, Path | None]:
    cfg = spec.style.get("music", {})
    sfx_cfg = spec.style.get("sfx", {"enabled": True})
    cuts = [s for s, _ in (plan["spans"] if plan else card_spans(timing))[1:]]
    seed = zlib.crc32(spec.slug.encode())
    v3 = {k: plan[k] for k in ("mood", "grid", "drop", "voice_end")} if plan else None
    st = Stage(wd, "music", {"cfg": cfg, "sfx": sfx_cfg, "dur": timing["duration"], "cuts": cuts, "seed": seed,
                             "events": events, "v3": v3, "code": _code(music)})
    if not st.done("music.wav"):
        st.begin()
        t0 = time.time()
        if v3:
            bed = music.render_music_v3(timing["duration"], v3["mood"], v3["grid"], seed, v3["drop"], v3["voice_end"])
        else:
            bed = music.render_music(timing["duration"], cfg, seed)
        sf.write(st.path("music.wav"), bed, music.SR, subtype="PCM_24")
        if sfx_cfg.get("enabled", True) and events:
            render = music.render_sfx_events_v3 if v3 else music.render_sfx_events
            fx = render(timing["duration"], events, sfx_cfg, seed + 1)
            sf.write(st.path("sfx.wav"), fx, music.SR, subtype="PCM_24")
        elif sfx_cfg.get("enabled", True) and cuts:
            fx = music.render_sfx(timing["duration"], cuts, sfx_cfg, seed + 1)
            sf.write(st.path("sfx.wav"), fx, music.SR, subtype="PCM_24")
        st.finish(seconds=round(time.time() - t0, 1))
        what = (f"{v3['mood']['name']} groove at {v3['grid']['bpm']:.1f} bpm in {v3['mood']['key']}" if v3
                else f"bed in key {cfg.get('key', 'D')}")
        log.info(f"[{spec.slug}] music: synthesised {timing['duration']:.1f}s {what} ({time.time() - t0:.1f}s)")
    else:
        log.info(f"[{spec.slug}] music: cached")
    sfx = st.path("sfx.wav")
    return st.path("music.wav"), (sfx if sfx.exists() else None)


def stage_mix(spec: Spec, wd: Path, voice: Path, bed: Path, sfx: Path | None, salt: int,
              plan: dict | None = None, timing: dict | None = None) -> dict:
    cfg = spec.style.get("mix", {})
    music_db = float(cfg.get("music_db", -20))
    sfx_db = float(cfg.get("sfx_db", -26))
    regions = plan["regions"] if plan else None
    st = Stage(wd, "mix", {"v": file_digest(voice), "m": file_digest(bed), "s": file_digest(sfx) if sfx else None,
                           "music_db": music_db, "sfx_db": sfx_db, "salt": salt, "regions": regions,
                           "code": _code(assemble, audio) if plan else _code(assemble)})
    if not st.done("audio.wav", "mix.json"):
        st.begin()
        if plan:
            info = assemble.mix_audio_v3(voice, bed, sfx, st.path("audio.wav"), regions, sfx_db=sfx_db)
        else:
            info = assemble.mix_audio(voice, bed, sfx, st.path("audio.wav"), music_db, sfx_db)
        write_json(st.path("mix.json"), info)
        st.finish(**{k: v for k, v in info.items() if k != "final"})
        if plan:
            log.info(f"[{spec.slug}] mix: voice chain on, music {info['music_open_lu']:.0f} LU under the voice in the "
                     f"pauses and {info['music_ducked_lu']:.0f} LU under it while talking, final {info['final']['I']:.1f} LUFS / "
                     f"{info['final']['TP']:.1f} dBTP ({info['loudnorm_type']})")
        else:
            log.info(f"[{spec.slug}] mix: music {info['music_below_voice_lu']:.0f} LU under voice, final "
                     f"{info['final']['I']:.1f} LUFS / {info['final']['TP']:.1f} dBTP ({info['loudnorm_type']})")
    else:
        log.info(f"[{spec.slug}] mix: cached")
    return read_json(st.path("mix.json"))


def find_broll(spec: Spec) -> Path | None:
    """Optional user footage: input/broll/<slug>.* or input/broll/<slug>/* (first video file)."""
    base = ROOT / "input" / "broll"
    cands = sorted(base.glob(f"{spec.slug}.*")) + sorted((base / spec.slug).glob("*")) if base.exists() else []
    vids = [p for p in cands if p.suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".m4v"}]
    return vids[0] if vids else None


def stage_render_motion(spec: Spec, wd: Path, tl: dict, tokens: list[dict], audio: Path, res: Result) -> tuple[Path, list]:
    times = qa.caption_times(tokens)
    st = Stage(wd, "motion", {"tl": tl, "audio": file_digest(audio), "times": times, "code": motion.code_digest()})
    if st.done("final.mp4", "refs.json"):
        log.info(f"[{spec.slug}] render: cached (motion engine)")
        res.interrupts = read_json(st.path("interrupts.json")) if st.path("interrupts.json").exists() else None
        res.world = read_json(st.path("world.json")) if st.path("world.json").exists() else None
        return st.path("final.mp4"), read_json(st.path("refs.json"))
    st.begin()
    info = motion.render(tl, audio, st.path("final.mp4"), st.path("frames"), caption_times=times)
    refs = [[t, p] for t, p in info["refs"]]
    write_json(st.path("refs.json"), refs)
    write_json(st.path("interrupts.json"), info.get("interrupts", []))
    res.interrupts = info.get("interrupts", [])
    res.world = info.get("world") or None
    res.engines["world_error"] = info.get("world_error", "")
    if res.world:
        write_json(st.path("world.json"), res.world)
    st.finish(**{k: v for k, v in info.items() if k != "refs"})
    if info["errors"]:
        res.fallbacks.append(f"motion engine notes: {'; '.join(info['errors'])[:200]}")
    return st.path("final.mp4"), refs


def stage_render(spec: Spec, wd: Path, timing: dict, tokens: list[dict], ass: Path, audio: Path, salt: int,
                 res: Result, tl: dict | None = None) -> tuple[Path, list | None]:
    if tl is not None and tl.get("world"):
        try:
            mp4, refs = stage_render_motion(spec, wd, tl, tokens, audio, res)
            if res.world is None:
                raise RuntimeError(f"3D world did not start: {res.engines.get('world_error', '?')}")
            w = tl["world"]
            res.engines["visuals"] = (f"World Engine v4 (Chrome + three.js: a {w['name']} world, {w['palette']} palette, "
                                      f"{w['finish']} finish, {w['camera']} camera, 3D set pieces, kinetic captions)")
            return mp4, refs
        except Exception as e:  # noqa: BLE001 - the 2D engine and the Pillow cards still work
            msg = f"3D world failed -> 2D motion engine ({type(e).__name__}: {str(e).splitlines()[0][:200]})"
            log.warning(f"[{spec.slug}] FALLBACK: {msg}")
            res.fallbacks.append(msg)
            res.world = None
            tl = {**tl, "world": None}
    if tl is not None:
        try:
            mp4, refs = stage_render_motion(spec, wd, tl, tokens, audio, res)
            res.engines["visuals"] = "Motion Engine v3 (Chrome: living shader backgrounds, 3D, physics, maps, " \
                                     "data and tech scenes, GL transitions, kinetic captions)"
            return mp4, refs
        except Exception as e:  # noqa: BLE001 - the Pillow cards always work
            msg = f"motion engine failed -> Pillow cards ({type(e).__name__}: {str(e).splitlines()[0][:200]})"
            log.warning(f"[{spec.slug}] FALLBACK: {msg}")
            res.fallbacks.append(msg)
    res.engines["visuals"] = "generated cards (Pillow) + zoompan plate"
    theme = spec.style["theme"]
    spans = card_spans(timing)
    broll_file = find_broll(spec)
    broll = broll_file
    cues = beat_cues(timing, spans)
    seed = zlib.crc32(spec.slug.encode())
    pst = Stage(wd, "plate", {"t": theme, "s": seed, "c": _code(visuals)})
    if not pst.done("bg.png"):
        pst.begin()
        visuals.background_plate(theme, seed).save(pst.path("bg.png"), optimize=False, compress_level=1)
        pst.finish()
    plate = pst.path("bg.png")
    st = Stage(wd, "render", {"cards": [visuals.pillow_card(b.card) for b in spec.beats], "theme": theme, "series": spec.raw.get("series"),
                              "spans": spans, "cues": cues, "ass": file_digest(ass), "audio": file_digest(audio),
                              "plate": file_digest(plate), "broll": str(broll) if broll else None,
                              "motion": spec.style.get("motion", "push"), "salt": salt,
                              "code": _code(visuals, assemble)})
    if st.done("final.mp4"):
        log.info(f"[{spec.slug}] render: cached")
        return st.path("final.mp4"), None
    st.begin()
    track = visuals.CardTrack(theme, spec.raw.get("series", ""), [visuals.pillow_card(b.card) for b in spec.beats],
                              spans, cues, timing["duration"], broll=broll is not None)
    prev = st.path("previews")
    prev.mkdir(exist_ok=True)
    from PIL import Image
    bg = Image.open(plate).convert("RGBA").resize((W, int(W * 16 / 9)), Image.LANCZOS)
    for i in range(len(spans)):
        Image.alpha_composite(bg, track.still(i)).convert("RGB").save(prev / f"card{i + 1:02d}.jpg", quality=88)
    if broll:
        res.engines["visuals"] = f"user b-roll ({broll.name}) + cards"
    info = assemble.render_video(track.frames(), plate, broll, ass, audio, st.path("final.mp4"), timing["duration"],
                                 spec.style.get("motion", "push"))
    st.finish(**info)
    return st.path("final.mp4"), None


# --------------------------------------------------------------------------- caption .txt
def caption_text(spec: Spec, timing: dict, mp4_name: str, qa_rep: dict, engines: dict) -> str:
    post = spec.post
    tags = " ".join(h if h.startswith("#") else f"#{h}" for h in post.get("hashtags", []))
    voice_engine = engines.get("tts", "")
    gen = spec.raw.get("generated") or {}
    slot, brain_ = gen.get("slot") or {}, gen.get("brain") or {}
    lines = [f"TITLE: {post.get('title', spec.title)}"]
    if slot or spec.raw.get("series"):
        lines += [f"SERIES: {slot.get('series') or spec.raw.get('series')}"]
    if slot.get("post_time"):
        pt = slot["post_time"]
        lines += [f"POST AT (suggested): {pt['ist']} = {pt['et']} (US Eastern), slot {slot.get('slot')}"]
    lines += [
        "",
        "DESCRIPTION:",
        post["description"].strip(),
        "",
        tags,
        "",
        "AI DISCLOSURE (paste into the description):",
        "Narration is an AI-generated voice. Script, animation and music are original.",
        f"  (voice: {voice_engine} text-to-speech)",
        "",
        "PLATFORM AI LABEL: ON - the narration is a realistic synthetic voice.",
        "  YouTube: Altered or synthetic content = Yes | TikTok: AI-generated content = On | "
        "Instagram/Facebook: Add AI label = On",
    ]
    def shown(m: re.Match) -> str:     # display text, keeping punctuation that sat in the spoken part
        d, s = m.group(1), m.group(2).rstrip()
        return d + (s[-1] if s[-1:] in ",.;:!?" and d[-1:] not in ",.;:!?" else "")
    if engines.get("broll"):
        lines += ["", f"FOOTAGE CREDIT (add to the description): Video by {engines['broll']} on Pexels"]
    script = [re.sub(r"\[([^\]|]*)\|([^\]]*)\]", shown, b.say).replace("*", "") for b in spec.beats]
    lines += ["", "VOICEOVER SCRIPT (for the reviewer):"] + [f"  {i + 1}. {t}" for i, t in enumerate(script)]
    if brain_.get("hook"):
        lines += ["", f"HOOK (chosen from {len(brain_.get('hooks') or [])}, score {brain_.get('hook_score')}/31): {brain_['hook']}"]
    loop = brain_.get("loop") or {}
    if loop.get("question"):
        lines += [f"OPEN LOOP: \"{loop['question']}\" -> answered in beat {loop.get('payoff_beat')}"]
    if brain_.get("example"):
        lines += [f"CONCRETE EXAMPLE: {brain_['example']}"]
    if post.get("sources"):
        lines += ["", "SOURCES / FACT NOTES (for the reviewer, not for posting):"] + [f"  - {s}" for s in post["sources"]]
    if gen:
        lines += ["", f"SCRIPT WRITTEN BY: {gen.get('by')} on {gen.get('at')} - check every fact before posting."]
    lines += ["", f"FILE: {mp4_name} | {qa_rep.get('duration')} s | 1080x1920 | h264/aac | "
                  f"{qa_rep.get('loudness', {}).get('I', 0):.1f} LUFS",
              "STATUS: awaiting human review - not posted anywhere."]
    return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------- driver
def produce(spec_path: Path | dict, n: int, date: str, attempts: int = 3) -> Result:
    spec = load_spec(spec_path)
    res = Result(slug=spec.slug)
    wd = WORK / spec.slug
    speed = float(spec.voice.get("speed", 1.0))
    salt = 0
    use_motion = motion.enabled()
    v3_audio = audio.enabled()             # Phase 3 audio; any failure falls back to the classic audio
    dense = False                          # denser camera re-framing, after a render that held still
    holds: list[list[float]] = []          # stretches QA saw as still: the engine adds jolts there
    sticky: list[str] = []                 # fallback notes that must survive the per-attempt reset
    if use_motion:
        ok, why = motion.available()
        if not ok:
            log.warning(f"[{spec.slug}] FALLBACK: motion engine unavailable ({why}) -> Pillow cards")
            res.fallbacks.append(f"motion engine unavailable: {why}")
            use_motion = False
    world = None                           # Phase 5: the video's own 3D world (None: the 2D engine)
    if use_motion:
        try:
            world = variety.for_video(spec.slug, wd, spec.raw.get("series", ""))
        except Exception as e:  # noqa: BLE001 - the 2D engine still works
            log.warning(f"[{spec.slug}] FALLBACK: no 3D world ({type(e).__name__}: {e}) -> 2D motion engine")
            sticky.append(f"3D world setup failed -> 2D motion engine ({type(e).__name__})")
    lo, hi, target = qa.duration_window(spec.raw)
    for attempt in range(1, attempts + 1):
        res.fallbacks = list(sticky)
        try:
            log.info(f"[{spec.slug}] attempt {attempt}/{attempts}")
            timing = stage_voice(spec, wd, speed, res, v3_audio)
            dur = timing["duration"]
            if not (lo <= dur <= hi):
                # Phase 5 scripts run 40-45 s: the voice is sped up or slowed down a little to land there
                if target > 35:
                    new = min(1.12, max(0.9, speed * dur / target))
                else:
                    new = min(1.3, max(0.85, speed * dur / (42.0 if dur > hi else 24.0)))
                if abs(new - speed) < 0.01:
                    if qa.MIN_DUR <= dur <= qa.MAX_DUR:
                        log.warning(f"[{spec.slug}] voice runs {dur:.1f}s even at speed {speed:.2f}; keeping it")
                    else:
                        raise RuntimeError(f"voice runs {dur:.1f}s even at speed {speed:.2f}; script needs editing")
                else:
                    log.warning(f"[{spec.slug}] voice runs {dur:.1f}s (aim {lo:.0f}-{hi:.0f}s); retrying at speed {new:.2f}")
                    speed = new
                    continue
            res.engines["tts"] = f"{timing['engine']} ({timing['voice']})"
            res.engines["timing"] = timing["timing_source"]
            tokens = attach_times(spec, timing)
            write_json(wd / "tokens.json", tokens)
            ass = stage_captions(spec, wd, tokens, timing)
            tl, events = None, None
            plan = None
            if v3_audio:                     # Phase 3: the music's beat grid, and scene cuts snapped onto it
                try:
                    plan = audio.plan(spec, timing, card_spans(timing))
                    res.audio = {k: plan[k] for k in ("grid", "shifts", "on_grid", "cuts", "drop")} | {"mood": plan["mood"]["name"]}
                    log.info(f"[{spec.slug}] audio: {plan['mood']['name']} groove at {plan['grid']['bpm']:.1f} bpm, "
                             f"{plan['on_grid']}/{plan['cuts']} cuts on the beat (moved {max(map(abs, plan['shifts']), default=0):.2f}s at most)")
                except Exception as e:  # noqa: BLE001 - the classic bed and unsnapped cuts still work
                    msg = f"audio plan failed -> classic music ({type(e).__name__}: {str(e)[:160]})"
                    log.warning(f"[{spec.slug}] FALLBACK: {msg}")
                    res.fallbacks.append(msg)
                    plan = None
            if use_motion:
                for look in ([world, None] if world else [None]):      # the 3D world first, then the 2D engine
                    try:
                        spans = plan["spans"] if plan else card_spans(timing)
                        clips = stage_broll(spec, wd, spans, res)
                        tl = motion.build_timeline(spec, timing, tokens, spans, beat_cues(timing, spans), clips,
                                                   grid=plan["grid"] if plan else None, dense=dense, holds=holds, world=look)
                        tl = stage_audit(spec, wd, tl, res)
                        events = stage_events(spec, wd, tl)
                        if clips:
                            res.engines["broll"] = "; ".join(f"{c['credit']} ({c['url']})" for c in clips.values())
                        break
                    except Exception as e:  # noqa: BLE001
                        why = f"{type(e).__name__}: {str(e).splitlines()[0][:200]}"
                        msg = (f"3D world setup failed -> 2D motion engine ({why})" if look else
                               f"motion engine setup failed -> Pillow cards ({why})")
                        log.warning(f"[{spec.slug}] FALLBACK: {msg}")
                        res.fallbacks.append(msg)
                        tl, events = None, None
                        if look:
                            world = None             # the 2D engine for the rest of this video
            try:
                bed, sfx = stage_music(spec, wd, timing, events, plan)
                stage_mix(spec, wd, Path(wd / "voice" / "voice.wav"), bed, sfx, salt, plan, timing)
            except Exception as e:  # noqa: BLE001 - the classic bed and mix always work
                if plan is None:
                    raise
                msg = f"new music/mix failed -> classic music and mix ({type(e).__name__}: {str(e).splitlines()[0][:160]})"
                log.warning(f"[{spec.slug}] FALLBACK: {msg}")
                res.fallbacks.append(msg)
                plan = None
                bed, sfx = stage_music(spec, wd, timing, events, None)
                stage_mix(spec, wd, Path(wd / "voice" / "voice.wav"), bed, sfx, salt, None, timing)
            mix_wav = wd / "mix" / "audio.wav"
            mp4, refs = stage_render(spec, wd, timing, tokens, ass, mix_wav, salt, res, tl)
            rep = qa.check(mp4, timing["duration"], tokens, ass, refs=refs, engine="motion" if refs is not None else "pillow",
                           dur_range=(qa.MIN_DUR, qa.MAX_DUR),
                           audit=res.audit if refs is not None else None,
                           interrupts=res.interrupts if refs is not None else None,
                           loud_target=assemble.LOUD_I_V3 if plan else assemble.LOUD_I,
                           beat_grid=(plan["grid"], [s for s, _ in plan["spans"][1:]]) if plan and refs is not None else None)
            write_json(wd / "qa.json", rep)
            res.qa = rep
            if rep["passed"]:
                out_dir = OUTPUT / date
                out_dir.mkdir(parents=True, exist_ok=True)
                stem = f"{date}_{spec.slug}-{n}"
                res.mp4 = out_dir / f"{stem}.mp4"
                res.txt = out_dir / f"{stem}.txt"
                shutil.copy2(mp4, res.mp4)
                res.txt.write_text(caption_text(spec, timing, res.mp4.name, rep, res.engines), encoding="utf-8")
                res.status, res.duration, res.size_mb = "passed", rep["duration"], rep["size_mb"]
                log.info(f"[{spec.slug}] QA passed: {res.mp4.relative_to(ROOT)} ({rep['duration']}s, {rep['size_mb']} MB)")
                if res.world and world:
                    variety.record(spec.slug, world, opening=str(spec.beats[0].card.get("type", "")) if spec.beats else "",
                                   types=[str(b.card.get("type", "")) for b in spec.beats])
                return res
            log.warning(f"[{spec.slug}] QA failed: {rep['failures']}")
            res.error = "; ".join(rep["failures"])
            salt += 1                      # force fresh mix + render on the next attempt
            if v3_audio and any(("LUFS" in f or "peak" in f) for f in rep["failures"]):
                v3_audio = False             # an audio gate failed: the next attempt uses the classic audio
                sticky.append("new audio failed QA -> classic audio")
            if refs is not None:           # the engine's render is deterministic: change something before retrying
                if not dense and all(f.startswith("visual_change_every") for f in rep["failures"]):
                    dense = True             # it held still too long: once more, re-framing more and jolting there
                    mv = rep.get("motion") or {}
                    a, g = float(mv.get("hold_at") or 0), float(mv.get("longest_hold") or 0)
                    k = next((i for i, b in enumerate((tl or {}).get("beats", [])) if b["span"][0] <= a + 0.5 < b["span"][1]), None)
                    where = f"beat {k + 1} ({tl['beats'][k]['card'].get('type')})" if k is not None else "?"
                    if g:
                        holds.append([a, a + g])
                    log.warning(f"[{spec.slug}] held still {g:.1f}s from {a:.1f}s in {where}")
                    sticky.append(f"motion render held still at {a:.1f}s in {where} -> re-rendered with denser re-framing and jolts")
                elif world and res.world:
                    world = None             # the 3D world failed QA: the next attempt uses the 2D engine
                    sticky.append(f"3D world failed QA ({res.error[:120]}) -> 2D motion engine")
                else:
                    use_motion = False
                    res.fallbacks.append("motion render failed QA -> Pillow cards")
        except Exception as e:  # noqa: BLE001 - diagnose, log, retry
            res.error = f"{type(e).__name__}: {e}"
            log.exception(f"[{spec.slug}] attempt {attempt} failed: {res.error.splitlines()[0][:300]}")
            salt += 1
            if v3_audio:                     # whatever broke, the next attempt is made with the classic audio
                v3_audio = False
                sticky.append(f"attempt {attempt} failed ({type(e).__name__}) -> classic audio")
    res.status = "failed"
    return res
