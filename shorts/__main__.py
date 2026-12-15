"""Command line: python -m shorts {batch,render,preview,doctor,status}."""
from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

from . import deliver, queue
from .util import ROOT, WORK, log, setup_logging


def _spec_for(row: dict) -> Path | None:
    for cand in (row.get("spec"), f"specs/{row.get('slug')}.json" if row.get("slug") else None):
        if cand and (ROOT / cand).exists():
            return ROOT / cand
    return None


def _write_spec(row: dict) -> Path | None:
    """Ask the optional script writer for a spec; None when no writer is configured."""
    from . import writer
    row["slug"] = row.get("slug") or writer.slugify(row["topic"])
    ok, why = writer.available()
    if not ok:
        log.warning(f"row {row['id']}: no spec and no script writer ({why})")
        return None
    try:
        return writer.write_spec(row)
    except Exception as e:  # noqa: BLE001 - a writer failure must not stop the batch
        log.error(f"row {row['id']}: script writer failed: {e}")
        return None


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
    if not rows:
        log.error("topics.csv is empty or missing")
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

    # 2) produce the next N producible rows
    made = 0
    for row in rows:
        if made >= args.count:
            break
        if row not in queue.pending(rows, len(rows), args.retry_failed):
            continue
        spec = _spec_for(row) or _write_spec(row)
        if spec is None:
            queue.mark(row, status="needs_script", notes="no spec file and no script writer configured")
            queue.save(rows)
            continue
        made += 1
        queue.mark(row, status="pending", spec=str(spec.relative_to(ROOT)), notes="in progress")
        queue.save(rows)
        res = produce(spec, made, date)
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
    args = p.parse_args(argv)
    setup_logging(args.cmd, args.verbose)
    if args.cmd == "doctor":
        from .doctor import doctor
        return doctor(install=not args.no_install)
    return {"batch": cmd_batch, "render": cmd_render, "preview": cmd_preview, "status": cmd_status}[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main())
