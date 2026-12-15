#!/usr/bin/env bash
# Daily entry point: make the next videos from topics.csv (and upload them to Drive if configured).
#   ./run.sh                    -> next 3 topics
#   COUNT=1 ./run.sh --date 20261224
# Settings come from the environment or a git-ignored .env file next to this script:
#   GEMINI_API_KEY=...  (free script writer + automatic new topics)   DRIVE_DEST=gdrive:Shorts/review
#   TOPICS_SHEET_URL=...   TOPIC_THEMES=...   ANTHROPIC_API_KEY=... (paid alternative writer)
set -euo pipefail
cd "$(dirname "$0")"
if [ -f .env ]; then set -a; . ./.env; set +a; fi
VPY=".venv/bin/python"; [ -x "$VPY" ] || VPY=".venv/Scripts/python.exe"
[ -x "$VPY" ] || ./setup.sh
VPY=".venv/bin/python"; [ -x "$VPY" ] || VPY=".venv/Scripts/python.exe"
exec "$VPY" -m shorts batch --count "${COUNT:-3}" "$@"
