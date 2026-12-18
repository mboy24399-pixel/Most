# Licences of everything in the videos

Rule for this channel: only MIT, Apache-2.0, SIL OFL, CC0, CC-BY or public-domain material goes into a
video, and every piece is listed here. No downloaded clips, music, images or fonts from anywhere else.

## Fonts (`assets/fonts`)

| File | Font | Licence | Text |
|---|---|---|---|
| Anton-Regular.ttf | Anton | SIL OFL 1.1 | OFL-Anton.txt |
| ArchivoBlack-Regular.ttf | Archivo Black | SIL OFL 1.1 | OFL-ArchivoBlack.txt |
| Montserrat-Black.ttf, Montserrat-Bold.ttf, Montserrat-ExtraBold.ttf, Montserrat-SemiBold.ttf | Montserrat | SIL OFL 1.1 | OFL-Montserrat.txt |
| Poppins-Black.ttf, Poppins-Bold.ttf, Poppins-ExtraBold.ttf, Poppins-SemiBold.ttf | Poppins | SIL OFL 1.1 | OFL-Poppins.txt |
| Kalam-Bold.ttf | Kalam (handwriting, whiteboard scenes) | SIL OFL 1.1 | OFL-Kalam.txt |
| IBMPlexMono-Bold.ttf | IBM Plex Mono (terminal and code scenes) | SIL OFL 1.1 | OFL-IBMPlexMono.txt |
| DejaVuSans-Bold.ttf | DejaVu Sans | Bitstream Vera / DejaVu free licence (permissive, public-domain changes) | LICENSE-DejaVu.txt |

## Code libraries in the video engine (`motion/lib`)

| Library | Version | Licence | Text |
|---|---|---|---|
| three.js (3D scenes) | r187 | MIT | motion/lib/three/LICENSE |
| Matter.js (physics scenes) | 0.20.0 | MIT | motion/lib/matter/LICENSE |

## Data

| Data | Licence |
|---|---|
| Natural Earth 1:110m countries and populated places (`motion/data/world.json`, simplified) | Public domain |
| Tech-hub city coordinates in `motion/scenes_draw.js` | Facts (latitude/longitude), our own list |

Topic ideas (not shown in the videos): the content brain reads story titles from the Hacker News API
(`hacker-news.firebaseio.com`) and Wikipedia's most-read list (Wikimedia REST API, CC BY-SA text). Only
the idea is used: every script is written from scratch, fact-checked, and copies no wording from them.

## Made by us (no third-party material)

- Every scene, icon, doodle, mock-up interface, shader, transition, background and 3D model: drawn in code
  in `motion/` (no real brands, logos or people).
- Music, drums, risers, sound effects and the series badge stings: synthesised in code (`shorts/music.py`).
  No samples, loops or third-party music are used.
- Scripts: written for each video by the AI writer and fact-checked; no quotes from articles or videos.

## Voice and speech tools

| Tool | Use | Licence |
|---|---|---|
| Kokoro-82M (ONNX), voice af_heart | The narrator | Apache-2.0 |
| kokoro-onnx, onnxruntime | Runs Kokoro | MIT |
| faster-whisper | Word timing check | MIT |
| Piper | Emergency voice if Kokoro fails (code MIT; to be reviewed in the audio phase) | MIT |
| edge-tts | Off by default (an unofficial client of an online service); only with `TTS_EDGE=on` | — |

## Switched off by default

- Pexels stock footage: the Pexels licence is not on the list above, so it runs only with `BROLL=on`
  (and a `PEXELS_API_KEY` secret).
