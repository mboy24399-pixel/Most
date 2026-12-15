#!/usr/bin/env bash
# One-time, idempotent setup: system tools, Python venv + packages, models, smoke tests.
# Safe to re-run. Logs to logs/setup-<timestamp>.log. Never prints secrets.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p logs
LOG="logs/setup-$(date +%Y%m%d-%H%M%S).log"
exec > >(tee -a "$LOG") 2>&1
say() { printf '\n[setup] %s\n' "$*"; }
run() { printf '$ %s\n' "$*"; "$@"; }

OS="$(uname -s)"
SUDO=""
if [ "$OS" != "Darwin" ] && [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo -n"; fi
PM=""
for m in apt-get dnf yum pacman zypper apk brew choco winget; do
  if command -v "$m" >/dev/null 2>&1; then PM="$m"; break; fi
done
say "OS=$OS $(uname -m), package manager=${PM:-none}, cpus=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo ?)"
if command -v nvidia-smi >/dev/null 2>&1; then say "GPU: $(nvidia-smi -L 2>/dev/null | head -1)"; else say "GPU: none detected (CPU path is used)"; fi

pkg_install() {  # pkg_install <name per manager...>
  case "$PM" in
    apt-get) run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get update -qq || true
             run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "$@" ;;
    dnf|yum) run $SUDO "$PM" install -y "$@" ;;
    pacman)  run $SUDO pacman -S --noconfirm --needed "$@" ;;
    zypper)  run $SUDO zypper --non-interactive install "$@" ;;
    apk)     run $SUDO apk add --no-cache "$@" ;;
    brew)    run env HOMEBREW_NO_AUTO_UPDATE=1 brew install "$@" ;;
    choco)   run choco install -y "$@" ;;
    winget)  for p in "$@"; do run winget install -e --accept-package-agreements --accept-source-agreements --id "$p"; done ;;
    *)       return 1 ;;
  esac
}

# 1) ffmpeg + rclone (the doctor falls back to static builds in ./bin if this fails)
if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  say "installing ffmpeg"
  if [ "$PM" = "winget" ]; then pkg_install Gyan.FFmpeg || say "ffmpeg: package install failed; doctor will try a static build"
  else pkg_install ffmpeg || say "ffmpeg: package install failed; doctor will try a static build"; fi
fi
if ! command -v rclone >/dev/null 2>&1; then
  say "installing rclone"
  if [ "$PM" = "winget" ]; then pkg_install Rclone.Rclone || say "rclone: package install failed; doctor will fetch the release binary"
  else pkg_install rclone || say "rclone: package install failed; doctor will fetch the release binary"; fi
fi

# 2) Python 3.10+
find_python() {
  for c in python3.13 python3.12 python3.11 python3.10 python3 python; do
    if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null; then
      echo "$c"; return 0; fi
  done
  return 1
}
PY="$(find_python || true)"
if [ -z "$PY" ]; then
  say "installing Python 3"
  case "$PM" in
    apt-get) pkg_install python3 python3-venv python3-pip ;;
    brew)    pkg_install python@3.12 ;;
    choco)   pkg_install python312 ;;
    winget)  pkg_install Python.Python.3.12 ;;
    *)       pkg_install python3 python3-pip || true ;;
  esac
  PY="$(find_python)" || { say "ERROR: could not get Python 3.10+"; exit 1; }
fi
say "python: $($PY --version 2>&1) at $(command -v "$PY")"

# 3) virtualenv + packages (3 attempts each)
VPY=".venv/bin/python"; [ -x "$VPY" ] || VPY=".venv/Scripts/python.exe"
if [ ! -x "$VPY" ]; then
  say "creating .venv"
  if ! run "$PY" -m venv .venv; then
    [ "$PM" = "apt-get" ] && pkg_install python3-venv && run "$PY" -m venv .venv
  fi
  VPY=".venv/bin/python"; [ -x "$VPY" ] || VPY=".venv/Scripts/python.exe"
fi
for i in 1 2 3; do
  if run "$VPY" -m pip install --disable-pip-version-check -q --upgrade pip && \
     run "$VPY" -m pip install --disable-pip-version-check -q -r requirements.txt; then break; fi
  say "pip install failed (attempt $i/3)"; [ "$i" = 3 ] && say "continuing: the doctor reports what is missing"; sleep $((i * 5))
done

# 4) models, fallbacks and smoke tests
say "running the doctor"
run "$VPY" -m shorts doctor
say "setup complete (log: $LOG)"
