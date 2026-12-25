# Most: faceless vertical shorts pipeline

Turns a row of `topics.csv` into a finished 1080x1920 video (20-45 s) with an AI voiceover, word-by-word
burned-in captions, animated text cards, a quiet original music bed and a ready-to-paste caption file,
then hands both files to you **for human review**: as a zip to download from GitHub Actions, and/or in
Google Drive. **Nothing is ever posted anywhere.**

Everything runs with open-source tools: ffmpeg, Pillow, numpy, Kokoro-82M (TTS), faster-whisper, rclone.
No paid or third-party video-generation service is used. Scripts and new topics come from the Google
Gemini API on its free tier (optional; you can also write scripts by hand).

## Fully automatic and free (phone only)

1. Get a free Gemini API key: Google AI Studio (aistudio.google.com) > **Get API key**.
2. In this repository: **Settings > Secrets and variables > Actions > New repository secret**,
   name `GEMINI_API_KEY`, paste the key.
3. That's it. Every day from 06:47 India time (01:17 UTC) GitHub makes 3 new videos. GitHub's timer
   is best effort (a run can start hours late or be skipped), so four backup timers follow (08:17,
   10:47, 14:17 and 17:47 India time); whichever fires first makes the day's videos and the rest stop
   at once. To make videos right now: **Actions > shorts > Run workflow**.

### Getting the videos on your phone

* **Always-current zip link** (no setup): bookmark this on your home screen; one tap saves the newest
  day's zip, with each video and its caption `.txt`, to your Downloads folder:
  `https://github.com/mboy24399-pixel/Most/releases/latest/download/reels-latest.zip`
  (the last 7 days stay under **Releases**). Like the repository, the link is public.
* **Telegram, fully automatic** (about 3 minutes, once):
  1. In Telegram open **@BotFather**, send `/newbot`, pick a name and a username, and copy the token.
  2. Open your new bot and press **Start** (a bot cannot message you until you do).
  3. Get your numeric user id, e.g. from **@userinfobot** (press Start; it replies with your Id).
  4. Add two repository secrets: `TELEGRAM_BOT_TOKEN` (the token) and `TELEGRAM_CHAT_ID` (the id).
  5. In Telegram: **Settings > Data and Storage > Save to Gallery > Private chats** on, so the videos
     land in your phone's storage by themselves.

  Each day you get a checklist (fact notes, AI-label reminder, the zip link), then every video with its
  Facebook post text ready to copy, then the zip. A day with no videos sends a notice with the run's link.
* **Actions artifacts:** the run page's **Artifacts** has the same zip, kept 7 days.

Gemini writes each script and, when fewer than 6 topics are waiting, adds 9 new ones to `topics.csv`.
The channel niche is **AI & tech explained**: how AI works, everyday tech, internet and security basics,
computing concepts and tech history, explained as concepts that stay true (no product reviews, prices or
company news). Change it with the repository variable `TOPIC_THEMES`. The best free Flash model is picked
automatically and the run falls back to Flash-Lite when Flash's small free daily quota is used up.
A busy or hanging model is retried at most once and then tried last for the rest of the run, and each
topic gets at most 15 minutes of Gemini time, so a slow day for Gemini can't stall the daily run.
Scripts are 105-120 spoken words (40-45 seconds) in 9-11 short beats, so the picture changes every few
seconds, and open with a specific, surprising hook that the first card also shows, readable at the very
first frame; one concrete example carries the explanation.
Every video uses the same narrator, Kokoro's `af_heart` (its clearest voice), at a brisk ~160 words a minute with short
pauses, so the page has one recognisable voice and a brisk pace.
Before a script is used, a second Gemini call fact-checks it: every claim and number in the voiceover,
the on-screen text and the fact notes, including comparisons such as "matches" or "more than". Problems
go back to the writer to fix; a script that fails the check three times is not used (`FACT_CHECK=0`
turns the check off; if the check cannot run, the script is kept and marked `"fact_check": "skipped"`).
On the free tier Google may use prompts and replies to improve its products, so put nothing private in
topics or notes. The check catches most slips, not all: still read the fact notes in each `.txt` before
posting.

## Quick start

```bash
./setup.sh      # installs ffmpeg, rclone, Python venv + packages, downloads models, runs smoke tests
./run.sh        # makes the next 3 videos from topics.csv (and uploads them to Drive if configured)
```

Both scripts are idempotent. `setup.sh` is also run automatically by `run.sh` the first time.
Output: `output/YYYYMMDD/YYYYMMDD_<slug>-<n>.mp4` plus a `.txt` with the title, description, hashtags,
AI disclosure, platform AI-label settings, the voiceover script and fact notes for the reviewer.

## Google Drive (one-time, needs your Google account)

1. `rclone config` and create a remote of type `drive` named e.g. `gdrive` (scope `drive`, or
   `drive.file` if you let rclone create the folder). On a machine without a browser, run
   `rclone authorize "drive"` on one that has one and paste the token back.
2. Tell the pipeline where to put files, in the environment or in a git-ignored `.env` file:

   ```bash
   echo 'DRIVE_DEST=gdrive:Shorts/review' >> .env
   ```

Uploads go to `DRIVE_DEST/YYYYMMDD/`, are retried 3 times and verified by size. Without a working
destination the videos are still made, marked `rendered` in `topics.csv`, and uploaded on the next run.
`python -m shorts doctor` checks the remote. The rclone config and tokens are never printed or logged.

## Daily automation

**cron** (once a day; `run.sh` loads `.env`):

```cron
17 1 * * * cd /path/to/Most && ./run.sh >> logs/cron.log 2>&1
```

**GitHub Actions**: `.github/workflows/shorts.yml` runs once a day from 01:17 UTC (and on demand) and
makes `VIDEOS_PER_DAY` videos (repository variable, default 3). Backup timers at 02:47, 05:17, 08:47 and
12:17 UTC cover a skipped or late scheduled run: each run records the day's delivered count (India date)
in `state/last_batch.txt`, and a timer run makes only what is still missing for the day. A manual run
always makes the number you ask for (and counts toward the day). The finished videos and caption files
are uploaded as a zip artifact of the run (kept 7 days). Optional Drive upload: add the secret
`RCLONE_CONF` (the text of your `rclone.conf`, usually `~/.config/rclone/rclone.conf`) and the variable
`DRIVE_DEST`. It commits `topics.csv` (queue state) and any generated specs back to the repository. If this
repository is public, anyone signed in to GitHub can download the zip and read the scripts in `specs/`:
make it private if that matters (private repositories have a monthly quota of free Actions minutes and
500 MB of artifact storage).

A batch is resumable: every stage (voice, captions, music, mix, cards, render) is cached under
`work/<slug>/` by a hash of its inputs and code, so a re-run after a failure redoes only what changed.
A lock file stops two batches running at once.

## topics.csv

| column | meaning |
|---|---|
| `id`, `topic` | your list of ideas, processed top to bottom |
| `slug`, `spec` | the spec file for the row (`specs/<slug>.json` is found automatically) |
| `status` | empty/`pending` -> `rendered` (QA passed, not yet in Drive) -> `done`; also `needs_script`, `failed`, `skipped` (left out on purpose, e.g. off-niche) |
| `updated`, `output`, `drive`, `notes` | filled in by the pipeline |
| `series`, `score`, `source` | filled in by the content brain: which series, the topic's score (0-100), and where it came from (`evergreen`, `trending: ...`, `writer`, `queue`) |

Topics can also come from a Google Sheet: publish it to the web as CSV (File > Share > Publish to web) and
set `TOPICS_SHEET_URL`. New topics are appended to `topics.csv`, which keeps the progress, so the sheet
needs no write access.

A row needs a **spec** (the script plus card layout). Write one by hand (see `specs/` for examples), or
let the script writer draft it: `GEMINI_API_KEY` (free tier, used first) or `ANTHROPIC_API_KEY` (paid).
`SCRIPT_WRITER=gemini|claude|none` forces a choice and `GEMINI_MODEL` pins a model. Drafted specs are
marked `"review": "required"` and the `.txt` says who wrote the script. A topic's `notes` are passed to
the writer as an editor's angle. Rows without a spec are marked `needs_script` and re-checked on every
run; a topic the writer fails on twice is marked `failed`. If the writer itself is unreachable (bad key,
quota used up, network), rows are left untouched and retried on the next run. Automatic topics:
`AUTO_TOPICS=0` turns them off, `TOPIC_BUFFER` (default 6) and `TOPIC_BATCH` (default 9) tune the refill.

## Content brain (series, topics, hooks, retention)

Every day has 3 slots, and `content/calendar.json` says which series each slot gets (Mon-Sun, 21 slots a
week) and when to post it (8 AM, 12 PM and 8 PM US Eastern; the Telegram checklist and the `.txt` give
the time in India too, with US daylight saving handled). The five series: **AI Myth vs Fact**, **How It
Works in 30s**, **Scam Alert**, **Tech You Use Daily** and **AI News Explained**; each has its own look and
an intro badge in the first 3 seconds.

- **Topics** come from the evergreen bank (`content/evergreen.json`, 12 per series), today's tech stories
  (Hacker News and Wikipedia's most-read list, filtered to tech, used only for AI News Explained) and the
  writer's own ideas. Gemini scores each one for curiosity, shareability, visuals, clarity, niche fit and
  risk; risky ones and repeats of anything already made are dropped. The best ones wait in `topics.csv`.
- **Hooks**: for each video the writer drafts 5 hooks, a stricter judge scores them (specific,
  surprising, visual, true), simple rules rule out weak openings (greetings, broad "why" questions, more
  than 11 words), and the best true hook opens the video.
- **Retention pass**: every line is 15 words or fewer, the hook opens a question that is answered before
  the end, at least two rhythm-breaking scenes (quiz, 3D, physics, map...) appear, the last line calls
  back to the hook, the script names one concrete example, and the wording stays at school grade 9 or
  below. Every number on screen needs a fact note with a source, and the fact checker reads them twice
  (draft and final). The engine adds a hard cut or a flash jolt so nothing runs 8 s without a pattern
  interrupt, and QA fails a video that does.
- `BRAIN=off` (repository variable) goes back to the plain queue and the old writer; `HOOK_LAB=off`
  skips the hook contest. `python -m shorts brain-demo --telegram` writes today's slot-1 topic the old
  way and the new way and sends the new video, a before/after sheet and a report to Telegram (the
  `brain-check` workflow runs it on every pull request that changes the writer or the brain).

## Learning loop (Insights screenshots -> what the brain favours)

1. In Facebook, open **Insights > Reels** (last 7 days is fine) and take a screenshot; a single reel's
   insights page works too. Send the screenshots to your Telegram bot, any time, as photos.
2. Every 3 hours the `learn` workflow reads them: Gemini reads the numbers (views, average watch time,
   reactions, comments, shares, follows), each reel is matched to the script that made it by its title,
   and the numbers go into `data/reel_stats.csv` (page totals into `data/page_stats.csv`). The bot answers
   with what it read. Only your chat (`TELEGRAM_CHAT_ID`) is read; screenshots are never stored.
3. Once 6 or more reels have numbers, it works out what does better than the page's average (series,
   posting slot, hook style, topic source, music mood, length) and writes `content/weights.json`:
   - topic scores are multiplied by their series' and source's weight;
   - hooks in a style that did well get bonus points in the hook contest;
   - next week's calendar gives better series more slots (each series keeps 3-6 a week, so all keep being
     tested) and puts each day's strongest series at the best posting time.
   Weights stay between 0.7x and 1.4x and lean towards 1.0 while there are few reels.
4. Every Sunday morning (India time) a short Hinglish report arrives: top reels, the weakest, the series
   and hook styles that work, the best time, followers, and what changes next week. Send "report" to the
   bot (or run the `learn` workflow with "Send the weekly report now") to get one sooner. On Saturdays the
   daily checklist reminds you to send a screenshot.

`LEARN=off` (repository variable) keeps the weights out of the brain; numbers are still collected.
`python -m shorts learn --demo --telegram` is the TEST (a SAMPLE screenshot with made-up numbers; nothing
saved), run by the `learn-check` workflow for pull requests that change the learning loop. This is a
public repository, so the stored numbers are public too; make it private if that matters.

## Spec format (specs/*.json)

```json
{
  "slug": "doubling-rule", "title": "...", "series": "Money Math",
  "voice": {"engine": "kokoro", "name": "am_michael", "speed": 1.0, "lang": "en-us"},
  "beats": [
    {"say": "Divide [72|seventy two] by your yearly *return.*",
     "card": {"type": "equation", "parts": [{"text": "72", "cue": "seventy"}, {"text": "÷"}, {"text": "RATE"}]}}
  ],
  "style": {"theme": {...}, "captions": {...}, "music": {...}, "motion": "push"},
  "post": {"title": "...", "description": "...", "hashtags": ["#shorts"], "sources": ["fact notes"]}
}
```

* `say`: what the voice reads. `[shown|spoken]` shows one text and speaks another; `*word*` is
  highlighted in the captions. 3-9 beats, 55-135 spoken words.
* `card.type`: `title`, `stat`, `alert`, `equation`, `bars`, `list`, `pairs`, `compare`, `ring`, `grid`,
  `timeline`, `spectrum`, `scatter`, `sunset`. A `cue` word makes an element appear when it is spoken.
* `style`: colours, fonts (in `assets/fonts`, all OFL), pattern, caption mode (`box`, `color`, `pop`),
  music key/tempo/chords. Vary it per video; the script writer rotates six presets.

Commands: `python -m shorts preview specs/x.json` (card stills in `work/x/preview/`),
`python -m shorts render specs/x.json` (one video, no upload), `python -m shorts status`,
`python -m shorts doctor`.

## How each video is made

1. **Voice**: Kokoro-82M (ONNX, CPU). Its duration tensor is exposed so every word gets an exact start
   and end time. Fallback: Piper (edge-tts, an unofficial online client, only with `TTS_EDGE=on`).
   Pacing (Audio v3): Kokoro's own silence is trimmed from each beat and replaced by pauses that follow
   the story: 0.16 s after the hook, about 0.24 s between beats, 0.34 s after a question, 0.38 s before
   the beat that answers the hook's question, 0.32 s before the takeaway. The hook is read 3% faster, the
   answer and the takeaway 3% slower.
2. **Timing**: Kokoro's own durations; faster-whisper (`base.en`) transcribes the voice as a check, and
   provides the timing when the TTS engine has none. Last resort: proportional timing.
3. **Visuals: World Engine v4 (Phase 5)**: every video is its own 3D world, rendered with three.js in
   headless Chrome (software WebGL on the CPU, 720x1280 scaled to 1080x1920), and no two recent videos
   look alike:
   - 12 worlds (studio, neon city with a synthwave grid, space with ringed planets, a glowing circuit
     board, pastel clay, a night city with light trails, a data ocean, sky islands, a crystal cave, a void
     of floating shapes, hexagon portals, a desk), 20 colour palettes, 5 material finishes (gloss, clay,
     metal, toon, glass), 6 camera languages (glide, orbit, crane, handheld, snap, dutch), 5 entrance
     styles, 5 paths, 4 headline fonts;
   - every beat is a real 3D set piece standing in the world: extruded 3D headlines (letters traced from
     the font and extruded with a bevel), counting 3D numbers, 3D objects for all 61 icons, plaques,
     pedestals, terminal windows that type, search bars, phones with message bubbles, settings panels,
     3D bars, rings, donuts, line charts, sorting bars, dominoes that fall, towers that collapse, a quiz
     whose wrong answer drops away; all 50 card types the writer can pick have their own set piece;
   - the camera frames each set piece in the content band (clear of Facebook's buttons and the captions),
     changes angle on spoken words, and flies to the next piece at every cut (fly, swoop, barrel roll,
     dive, zip), with some cuts as GL shader transitions; a hard flight lands wherever a pattern
     interrupt is due;
   - the variety engine (`shorts/variety.py`, history in `state/variety.json`) keeps a world from coming
     back within 5 videos, a palette within 8, and a world + palette pair within 40; the script writer is
     told which opening cards recent videos used, so it opens differently;
   - text audit as below (3D text is projected to the screen and checked); if the world cannot start or
     fails, the video is made by the 2D Motion Engine v3 (then the Pillow cards), so the run never stops.
   `WORLD=off` (repository variable) goes back to the 2D engine; `WORLD=neon` (any world name) puts every
   video in that world. `python -m shorts world-sheets --telegram` sends the before/after and variety sheets.
   **Motion Engine v3** (`motion/`, the 2D fallback, drawn in headless Chrome, frame by frame, in parallel):
   - 60 fps when the time budget allows (a quick timing probe decides; else 30 fps), 1080x1920;
   - 14 living backgrounds: GLSL shaders (aurora, neon grid, bokeh, colour mesh, circuit, light rays,
     halftone, fluid ink that splats on every scene change, Voronoi cells, reaction-diffusion labyrinth,
     a raymarched gyroid fly-through, hyperspace warp, code rain) and a seeded Game of Life;
   - 50 scene templates. The 23 classic ones (title, stat, list, compare, bars, chat, padlock, flow,
     terminal, neural net, globe, chip, phone...) plus 27 new ones:
     real 3D with three.js (device turntables: phone, laptop, chip, server rack, satellite; a textured
     Earth with pins and flight arcs; glossy 3D bar charts; extruded 3D words), physics with Matter.js
     (a labelled tower knocked down by a wrecking ball, items pouring into a jar, a domino chain), particles
     (a swarm forming a word, hyperspace streaks), a whiteboard drawn stroke by stroke with a marker,
     scribble annotations, Vox-style maps (globe-to-region zoom, highlighted countries, dropping pins) and
     routes, data stories (bar-chart race, growing line, donut, size scale), and tech scenes (terminal,
     code diff, sorting with tones, packets through routers, storage/RAM/CPU speeds, a generic settings
     app with a tapping pointer, search results with a flagged ad, a gauge, a myth-or-fact quiz),
     plus kinetic typography 2.0;
   - every element enters on the word that names it; physics and 3D are computed from time alone, so
     any frame looks the same on any page;
   - 2D transitions (whip, push, zoom, iris, wipe, glitch, flash, spin, blinds, rack focus) and GL shader
     transitions (zoom-through on the main element, ink bleed, cube, page curl, morph, whip pan, RGB split,
     luma match), camera re-framing every ~2.3 s on spoken words, motion trails;
   - looks: 11 themes, each with bloom, light leaks and a colour grade; signature looks for the series;
   - text audit before rendering: every text must be inside the frame, clear of Facebook's buttons and
     caption area, big enough, not overlapping, and in contrast with what is behind it; a beat that fails
     gets a simpler card;
   - word-by-word kinetic captions (box, colour or pop style), kept clear of the button rail.
   If Chrome is missing or the engine fails, the video is made with the Pillow cards and `.ass` captions
   instead (`MOTION_ENGINE=off` forces that), so the daily run never stops. Feature switches:
   `MOTION_FPS` (auto/60/30), `MOTION_GL` (shader transitions), `MOTION_LOOKS` (bloom/grade), `MOTION_BUDGET_S`.
   `python -m shorts motion-demo --telegram` makes the TEST video; the `motion-check` workflow does that for
   every pull request that touches the engine. All third-party material is listed in `LICENSES.md`.
4. **Fallback visuals**: Pillow renders each card as transparent frames over a slow zoompan plate (or your
   own clip from `input/broll/`), with karaoke-style `.ass` captions burned in by libass.
5. **Music and sound (Audio v3)**: original music synthesised with numpy (pads, bass, a light rhythm
   section and plucks; nothing sampled), in a mood per series (playful, curious, tense, upbeat, newsy).
   - Beat grid: each video gets one tempo and phase, chosen so its scene cuts fall on the music's eighth
     notes; every cut is then nudged onto the grid (at most ~0.14 s, never into a spoken word). Camera
     re-framings and flash jolts land on the beat too. QA reports how many cuts are on the beat.
   - The groove steps back for one bar before the beat that answers the hook's question (a riser leads
     in) and comes back on it; it stops when the voice ends and the pads ring out.
   - Ducking: the music sits 19 LU under the voice while it talks and comes up to 11 LU under it in the
     pauses. It is planned from the word timings, so it dips just before each word run.
   - Sound effects on every visual event: whooshes on cuts, pops on entrances, ticks on counters,
     typing on text, thumps on stamps, impacts on jolts, a soft thump on every camera re-framing, and a
     sting for each series' intro badge. Effects dip 3 dB under speech.
   - Voice chain: high-pass, less boom, more presence and air, de-esser, gentle compressor.
   `AUDIO=classic` (repository variable) goes back to the Phase 2 audio: fixed pauses, a flat bed, -16
   LUFS. If the new music or mix ever fails, that video is made with the classic audio automatically.
   `python -m shorts audio-demo --telegram` makes the newest script with both audios and sends the two
   videos and a before/after sheet; the `audio-check` workflow does that for every pull request that
   touches the audio.
6. **Assembly**: one raw ffmpeg pass: libx264 CRF 18 preset fast, yuv420p, 30 or 60 fps, AAC 48 kHz,
   loudness -14 LUFS / -1.5 dBTP (a 4x-oversampled limiter, then a linear loudnorm correction).
7. **QA**: ffprobe (1080x1920, h264, aac, fps, duration matches the plan; scripts are written for 40-45 s and
   the voice is fitted into that window, 20-46.5 s is the hard limit), loudness and true
   peak, blank-frame scan every 0.5 s, and a pixel check that the captions are really burned in (against
   the engine's own caption render, or the `.ass` render for Pillow videos). A video that fails is
   re-rendered (up to 3 attempts; a motion render that fails QA is redone with the Pillow cards); a
   failing file is never delivered.

## Compliance

* Scripts, visuals and music are original; the AI voice is disclosed in every `.txt`, which also lists
  the platform AI-label switches to turn on.
* Only use footage you have rights to in `input/`.
* Fact notes in the `.txt` are for the reviewer: check them before posting.

## Logs

`logs/<command>-<timestamp>.log` records every command run (secrets, tokens and rclone config values are
redacted). `work/<slug>/qa.json` has the full QA report; `work/doctor.json` the environment report.
