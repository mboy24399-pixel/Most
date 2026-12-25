"""Command line: python -m shorts {batch,render,preview,doctor,status}."""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path

from . import deliver, queue
from .util import ROOT, SPECS, WORK, log, setup_logging


def _spec_for(row: dict) -> Path | None:
    for cand in (row.get("spec"), f"specs/{row.get('slug')}.json" if row.get("slug") else None):
        if cand and (ROOT / cand).exists():
            return ROOT / cand
    return None


def _write_spec(row: dict) -> tuple[Path | None, str]:
    """Ask the script writer for a spec: (path, "") on success, else (None, why) where why is
    "none" (no writer configured), "content" (no valid script for this topic) or "api" (the
    provider itself failed: key, quota or network - not the topic's fault)."""
    from . import writer
    row["slug"] = row.get("slug") or writer.slugify(row["topic"])
    ok, why = writer.available()
    if not ok:
        log.warning(f"row {row['id']}: no spec and no script writer ({why})")
        return None, "none"
    try:
        path = writer.write_spec(row)
    except Exception as e:  # noqa: BLE001 - a writer failure must not stop the batch
        log.error(f"row {row['id']}: script writer failed: {e}")
        return None, "api"
    return path, "" if path else "content"


def _final_run() -> bool:
    """False for the day's earlier timer runs (FINAL_RUN=0): a later backup timer still comes."""
    return os.environ.get("FINAL_RUN", "1").strip() != "0"


def _env_int(name: str, default: int) -> int:
    try:
        return max(0, int(os.environ.get(name, "").strip() or default))
    except ValueError:
        return default


def _refill_topics(rows: list[dict]) -> int:
    """Keep the queue stocked through the content brain: scored topics for every series (evergreen bank,
    trending stories, the writer's suggestions). AUTO_TOPICS=0 turns this off; BRAIN=off uses the older
    refill (TOPIC_BATCH unscored topics when fewer than TOPIC_BUFFER are waiting)."""
    if os.environ.get("AUTO_TOPICS", "1").strip().lower() in ("0", "false", "no", "off"):
        return 0
    from . import brain, writer
    if brain.enabled():
        try:
            added = brain.refill(rows)
            queue.save(rows)
            return added
        except Exception as e:  # noqa: BLE001 - a failed refill must not stop the batch
            log.warning(f"topics: content brain refill failed ({type(e).__name__}: {e}); trying the plain refill")
    if not writer.available()[0]:
        return 0
    buffer = _env_int("TOPIC_BUFFER", 6)
    waiting = len(queue.pending(rows, len(rows)))
    if waiting >= buffer:
        return 0
    try:
        items = writer.suggest_topics([r["topic"] for r in rows], max(buffer - waiting, _env_int("TOPIC_BATCH", 9)))
    except Exception as e:  # noqa: BLE001 - an empty refill must not stop the batch
        log.warning(f"topics: could not get new topics ({e})")
        return 0
    added = queue.add_topics(rows, items, {p.stem for p in SPECS.glob("*.json")})
    if added:
        queue.save(rows)
    log.info(f"topics: {waiting} waiting, {added} new topic(s) added to topics.csv")
    return added


def _stamp_slot(spec: Path, date: str, slot: int, row: dict) -> None:
    """Record the video's slot, series and suggested posting time in its spec (caption file, Telegram)."""
    from . import brain
    try:
        data = json.loads(spec.read_text(encoding="utf-8"))
        series = data.get("series") if data.get("series") in brain.SERIES else row.get("series") or brain.series_for(date, slot)
        data.setdefault("generated", {})["slot"] = {"date": str(date), "slot": slot, "series": series,
                                                    "post_time": brain.post_time(date, slot)}
        spec.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    except Exception as e:  # noqa: BLE001 - the posting time is a nice-to-have, never a reason to stop
        log.warning(f"could not stamp the posting slot into {spec.name}: {e}")


def _stamp_video(spec: Path, res) -> None:
    """Record what the finished video was like (length, music), for the learning loop."""
    try:
        data = json.loads(spec.read_text(encoding="utf-8"))
        a = res.audio or {}
        data.setdefault("generated", {})["video"] = {
            "duration": res.duration, "fps": (res.qa or {}).get("fps"), "mood": a.get("mood", ""),
            "bpm": (a.get("grid") or {}).get("bpm"), "visuals": "motion" if "Motion Engine" in res.engines.get("visuals", "") else "cards"}
        spec.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    except Exception as e:  # noqa: BLE001 - a nice-to-have, never a reason to stop
        log.warning(f"could not stamp the video details into {spec.name}: {e}")


def _writer_fails(notes: str) -> int:
    m = re.search(r"script writer failed (\d+)x", notes or "")
    return int(m.group(1)) if m else 0


def _with_marker(row: dict, marker: str) -> str:
    """Keep the row's own notes (e.g. a topic's angle) and add a [status] marker after them."""
    from .writer import editor_notes
    base = editor_notes(row)
    return f"{base} [{marker}]" if base else marker


def _lock(path: Path):
    """Exclusive non-blocking lock held for the life of the process (POSIX and Windows)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fh = open(path, "a+")
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        fh.close()
        return None
    return fh


def summary(results: list[dict]) -> str:
    head = ["file", "duration", "size", "QA", "Drive path", "engines / fallbacks"]
    rows = []
    for r in results:
        rows.append([r.get("file", "-"), f"{r.get('duration', 0):.1f}s" if r.get("duration") else "-",
                     f"{r.get('size_mb', 0):.1f} MB" if r.get("size_mb") else "-", r.get("qa", "-"),
                     r.get("drive", "-"), r.get("notes", "")])
    widths = [max(len(str(x)) for x in col) for col in zip(head, *rows)] if rows else [len(h) for h in head]
    line = "+".join("-" * (w + 2) for w in widths)
    out = [" | ".join(str(h).ljust(w) for h, w in zip(head, widths)), line]
    out += [" | ".join(str(c).ljust(w) for c, w in zip(row, widths)) for row in rows]
    return "\n".join(out)


def cmd_batch(args: argparse.Namespace) -> int:
    from .pipeline import produce
    lock = _lock(WORK / ".batch.lock")          # held until the process exits
    if lock is None:
        log.error("another batch is running (work/.batch.lock); exiting")
        return 2
    date = args.date or time.strftime("%Y%m%d")
    dest = deliver.destination(args.drive)
    rows = queue.load()
    sheet = args.sheet or os.environ.get("TOPICS_SHEET_URL")
    if sheet:
        try:
            if queue.sync_sheet(rows, sheet):
                queue.save(rows)
        except Exception as e:  # noqa: BLE001 - fall back to the local queue
            log.warning(f"sheet: could not read the topics sheet ({type(e).__name__}: {e}); using topics.csv as is")
    from .writer import available as writer_available
    log.info(f"script writer: {writer_available()[1]}")
    _refill_topics(rows)
    if not rows:
        log.error("topics.csv is empty or missing (and no script writer to suggest topics)")
        return 2
    results: list[dict] = []

    # 1) finish deliveries that failed on an earlier run
    for row in queue.undelivered(rows):
        files = [ROOT / row["output"], (ROOT / row["output"]).with_suffix(".txt")]
        if all(f.exists() for f in files):
            up = deliver.upload(files, dest, subfolder=files[0].parent.name) if dest else {"status": "blocked"}
            if up["status"] == "uploaded":
                queue.mark(row, status="done", drive=up["paths"][0])
                queue.save(rows)

    # 2) produce the next N videos: each slot of the day gets the calendar's series, best topic first
    from . import brain
    made = 0
    writer_down = False                  # the provider failed (key, quota, network): stop asking it this run
    content_fails = 0                    # topics the writer could not script this run
    done_today = brain.delivered_today(date)
    tried: list[dict] = []
    while made < args.count:
        slot = done_today + made + 1
        row = brain.pick(rows, date, slot, args.retry_failed, exclude=tried)
        if row is None:
            break
        tried.append(row)
        spec, why = _spec_for(row), ""
        if spec is None:
            if writer_down:
                continue                 # left as it is; retried on the next run
            spec, why = _write_spec(row)
        if spec is None:
            if why == "api":
                writer_down = True       # not the topic's fault: leave the row untouched for the next run
                continue
            if why == "content":
                content_fails += 1
                if content_fails >= 4:   # the model keeps failing today: save the free quota for tomorrow
                    writer_down = True
                fails = _writer_fails(row.get("notes", "")) + 1
                queue.mark(row, status="failed" if fails >= 2 else "needs_script",
                           notes=_with_marker(row, f"script writer failed {fails}x: no valid script, see logs"))
            else:
                queue.mark(row, status="needs_script",
                           notes=_with_marker(row, "no spec file and no script writer configured"))
            queue.save(rows)
            continue
        made += 1
        _stamp_slot(spec, date, slot, row)
        queue.mark(row, status="pending", spec=str(spec.relative_to(ROOT)), notes="in progress")
        queue.save(rows)
        res = produce(spec, made, date)
        if res.status == "passed":
            _stamp_video(spec, res)
        entry = {"file": res.mp4.name if res.mp4 else row.get("slug"), "duration": res.duration,
                 "size_mb": res.size_mb, "qa": "PASS" if res.status == "passed" else "FAIL"}
        notes = [f"tts={res.engines.get('tts', '?')}", f"timing={res.engines.get('timing', '?')}"]
        notes += [f"FALLBACK {f.split(' (')[0]}" for f in res.fallbacks]
        if res.status == "passed" and res.mp4 and res.txt:
            up = deliver.upload([res.mp4, res.txt], dest, subfolder=date) if dest else \
                {"status": "blocked", "reason": deliver.check(dest)[1]}
            if up["status"] == "uploaded":
                queue.mark(row, status="done", output=str(res.mp4.relative_to(ROOT)), drive=up["paths"][0], notes="")
                entry["drive"] = up["paths"][0]
            else:
                queue.mark(row, status="rendered", output=str(res.mp4.relative_to(ROOT)),
                           notes=f"Drive: {up['reason']}"[:200])
                entry["drive"] = f"NOT UPLOADED ({up['status']})"
                notes.append(f"Drive: {up['reason']}")
        else:
            queue.mark(row, status="failed", notes=res.error[:300])
            entry["drive"] = "-"
            notes.append(res.error[:160])
        entry["notes"] = "; ".join(notes)
        results.append(entry)
        queue.save(rows)

    print("\n" + summary(results) + "\n", flush=True)
    for e in results:
        log.debug(f"summary: {e}")
    if made < args.count:
        log.warning(f"only {made} producible row(s) found; add specs or configure a script writer")
    failed = sum(1 for e in results if e["qa"] != "PASS")
    if (failed or not results) and not _final_run():
        # a backup timer later today makes whatever is still missing: no red run, no false alarm
        log.warning(f"{failed or args.count} video(s) not made this run; a later timer today will try again")
        return 0
    return 1 if failed or not results else 0


def cmd_render(args: argparse.Namespace) -> int:
    from .pipeline import produce
    res = produce(Path(args.spec), args.n, args.date or time.strftime("%Y%m%d"))
    print(summary([{"file": res.mp4.name if res.mp4 else res.slug, "duration": res.duration, "size_mb": res.size_mb,
                    "qa": "PASS" if res.status == "passed" else "FAIL", "drive": "-",
                    "notes": "; ".join([f"tts={res.engines.get('tts')}", f"timing={res.engines.get('timing')}"]
                                       + res.fallbacks + ([res.error] if res.error else []))}]))
    return 0 if res.status == "passed" else 1


def cmd_preview(args: argparse.Namespace) -> int:
    """Render each card's settled look over the background plate (fast visual check)."""
    import zlib
    from PIL import Image
    from . import visuals
    from .spec import load_spec
    spec = load_spec(Path(args.spec))
    theme = spec.style["theme"]
    n = len(spec.beats)
    spans = [(i * 4.0, (i + 1) * 4.0) for i in range(n)]
    track = visuals.CardTrack(theme, spec.raw.get("series", ""), [b.card for b in spec.beats], spans,
                              [[] for _ in range(n)], n * 4.0)
    bg = visuals.background_plate(theme, zlib.crc32(spec.slug.encode()), scale=1).convert("RGBA")
    out = WORK / spec.slug / "preview"
    out.mkdir(parents=True, exist_ok=True)
    for i in range(n):
        Image.alpha_composite(bg, track.still(i)).convert("RGB").save(out / f"card{i + 1:02d}.jpg", quality=88)
    log.info(f"previews: {out.relative_to(ROOT)}")
    return 0


def cmd_notify(args: argparse.Namespace) -> int:
    """Send the day's videos to Telegram; delivery problems are logged, never fatal."""
    from .notify import send_day
    send_day(args.date or time.strftime("%Y%m%d"), Path(args.zip) if args.zip else None, args.zip_url, args.run_url)
    return 0


def cmd_motion_demo(args: argparse.Namespace) -> int:
    """Make the built-in demo video with Motion Engine v3 (real voice, music, QA); optionally send it to Telegram."""
    import json
    from . import notify
    from .pipeline import produce
    from .writer import PRESETS, series_preset, style_for
    spec = json.loads((ROOT / "motion" / "demo.json").read_text())
    preset = args.preset if args.preset in PRESETS else sorted(PRESETS)[0]
    series = spec.get("series", "") if args.preset in ("", "series") else ""
    spec["style"] = style_for(preset, series)
    spec["slug"] = f"motion-demo-{series_preset(series) or preset}"
    res = produce(spec, 1, args.date or time.strftime("%Y%m%d"))
    print(summary([{"file": res.mp4.name if res.mp4 else res.slug, "duration": res.duration, "size_mb": res.size_mb,
                    "qa": "PASS" if res.status == "passed" else "FAIL", "drive": "-",
                    "notes": "; ".join([f"visuals={res.engines.get('visuals')}"] + res.fallbacks + ([res.error] if res.error else []))}]))
    vis = res.engines.get("visuals", "")
    engine_ok = res.status == "passed" and ("Motion Engine" in vis or "World Engine" in vis)
    if res.status == "passed" and args.telegram and notify.configured():
        q = res.qa or {}
        w = res.world or {}
        eng = f"3D World Engine v4 - {w.get('name')} world, {w.get('palette')} colours" if w else "Motion Engine v3"
        cap = (f"🎬 TEST: {eng} ({res.duration:.0f}s, {q.get('fps', 30)} fps, {res.size_mb} MB, QA "
               f"{'pass' if res.status == 'passed' else 'fail'})\n"
               "Yeh sirf TEST video hai - post mat karna. Bas dekh ke batao kaisa laga.")
        notify._ok(notify._call("sendVideo", {"chat_id": os.environ["TELEGRAM_CHAT_ID"].strip(), "caption": cap,
                                              "supports_streaming": "true", "width": 1080, "height": 1920},
                                {"video": (res.mp4.name, res.mp4)}), "demo video")
    return 0 if engine_ok else 1


def cmd_motion_bench(args: argparse.Namespace) -> int:
    """Engine speed on this machine: frames per second for 1, 2 and 4 pages, with per-phase timing
    (in a 3D world unless --world off)."""
    import json
    from . import motion, variety
    from .spec import load_spec
    from .writer import style_for
    raw = json.loads((ROOT / "motion" / "demo.json").read_text())
    raw["style"] = style_for("plum-coral")
    spec = load_spec(raw)
    world = None if args.world == "off" else variety.pick("bench", history=[], seed=7)
    if world and args.world not in ("", "auto"):
        world["name"] = args.world
    tl = motion.synthetic_timeline(spec, world=world)
    pages = tuple(int(x) for x in args.pages.split(","))
    print(f"engine: {'3D world ' + world['name'] + ' / ' + world['palette'] if world else '2D motion engine'}")
    for row in motion.bench(tl, args.frames, pages):
        print(f"{row['pages']} page(s): {row['fps']:5.1f} fps | per frame on page 1: bg {row['bg']} ms, scenes {row['scene']}, "
              f"overlays {row['over']}, captions {row['cap']}, jpeg {row['enc']} ms")
    return 0


def cmd_world_sheets(args: argparse.Namespace) -> int:
    """Phase 5 TEST: before/after (2D engine vs 3D world) and variety (six worlds) sheets of the demo script."""
    from . import world_demo
    return world_demo.run(telegram=args.telegram)


def cmd_status(_: argparse.Namespace) -> int:
    rows = queue.load()
    for r in rows:
        print(f"{r['id']:>3}  {r['status'] or 'pending':<12} {r['slug']:<22} {r['output'] or ''}")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="shorts", description="Faceless shorts pipeline")
    p.add_argument("-v", "--verbose", action="store_true")
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("batch", help="produce the next N rows of topics.csv and upload them")
    b.add_argument("--count", type=int, default=3)
    b.add_argument("--date", help="YYYYMMDD used in file names (default: today)")
    b.add_argument("--drive", help="rclone destination remote:folder (default: $DRIVE_DEST)")
    b.add_argument("--retry-failed", action="store_true")
    b.add_argument("--sheet", help="Google Sheet CSV export URL to pull new topics from (default: $TOPICS_SHEET_URL)")
    r = sub.add_parser("render", help="produce one spec (no queue, no upload)")
    r.add_argument("spec")
    r.add_argument("--n", type=int, default=1)
    r.add_argument("--date")
    pv = sub.add_parser("preview", help="card stills for a spec")
    pv.add_argument("spec")
    d = sub.add_parser("doctor", help="check/install the toolchain and run smoke tests")
    d.add_argument("--no-install", action="store_true")
    sub.add_parser("status", help="show the topics queue")
    nt = sub.add_parser("notify", help="send a day's videos to Telegram (needs TELEGRAM_BOT_TOKEN/CHAT_ID)")
    nt.add_argument("--date", help="YYYYMMDD of the output folder (default: today)")
    nt.add_argument("--zip", default="", help="zip of the day's files to attach")
    nt.add_argument("--zip-url", default=os.environ.get("ZIP_URL", ""), help="always-current zip link")
    nt.add_argument("--run-url", default=os.environ.get("RUN_URL", ""), help="link to this run's log")
    md = sub.add_parser("motion-demo", help="make the Motion Engine v3 demo video (and send it to Telegram)")
    md.add_argument("--preset", default="series", help="look: one of the writer's presets, or 'series' for the demo's series look")
    md.add_argument("--date", help="YYYYMMDD used in the file name (default: today)")
    md.add_argument("--telegram", action="store_true", help="send the result to Telegram if configured")
    bd = sub.add_parser("brain-demo", help="content brain TEST: write today's slot topic old way and new way, "
                                           "make the new video, send video + before/after + report to Telegram")
    bd.add_argument("--date", help="YYYYMMDD (default: today, India date)")
    bd.add_argument("--slot", type=int, default=1)
    bd.add_argument("--telegram", action="store_true")
    ln = sub.add_parser("learn", help="learning loop: read Insights screenshots sent to the Telegram bot, update "
                                      "data/reel_stats.csv and content/weights.json, send the Sunday report")
    ln.add_argument("--report", action="store_true", help="send the weekly report now")
    ln.add_argument("--demo", action="store_true", help="TEST with a sample screenshot and sample numbers (nothing saved)")
    ln.add_argument("--telegram", action="store_true", help="with --demo: send the TEST to Telegram")
    ad = sub.add_parser("audio-demo", help="audio TEST: one script with the classic and the new audio; "
                                           "both videos + before/after sheet + report to Telegram")
    ad.add_argument("--spec", help="spec file (default: the newest script in specs/)")
    ad.add_argument("--date", help="YYYYMMDD used in the file names (default: today, India date)")
    ad.add_argument("--telegram", action="store_true")
    ws = sub.add_parser("world-sheets", help="3D world TEST: before/after and variety sheets of the demo script "
                                                "(sent to Telegram with --telegram)")
    ws.add_argument("--telegram", action="store_true")
    mb = sub.add_parser("motion-bench", help="measure Motion Engine v3 speed on this machine")
    mb.add_argument("--frames", type=int, default=90)
    mb.add_argument("--pages", default="1,2,4")
    mb.add_argument("--world", default="auto", help="auto (a 3D world), a world name, or off (the 2D engine)")
    args = p.parse_args(argv)
    setup_logging(args.cmd, args.verbose)
    if args.cmd == "doctor":
        from .doctor import doctor
        return doctor(install=not args.no_install)
    if args.cmd == "learn":
        if args.demo:
            from .learn_demo import run as learn_demo
            return learn_demo(args.telegram)
        from .learn import run as learn_run
        return learn_run(True, args.report)
    if args.cmd == "audio-demo":
        from .audio_demo import run as audio_run
        return audio_run(args.spec, args.telegram, args.date)
    if args.cmd == "brain-demo":
        from . import brain
        from .brain_demo import run
        return run(args.date or brain._date(None).strftime("%Y%m%d"), args.slot, args.telegram)
    return {"batch": cmd_batch, "render": cmd_render, "preview": cmd_preview, "status": cmd_status,
            "notify": cmd_notify, "motion-demo": cmd_motion_demo, "motion-bench": cmd_motion_bench,
            "world-sheets": cmd_world_sheets}[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main())
