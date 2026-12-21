#!/usr/bin/env bash
# SubtitleOS one-click launcher for Linux and macOS.
#
#   ./start.sh          dev mode  (hot reload)
#   ./start.sh prod     production mode (build + serve)
#
# Installs Node.js and project dependencies automatically when missing,
# then opens Google Chrome (or your default browser) when the app is ready.
set -u

PORT="${PORT:-8080}"
URL="http://localhost:$PORT"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT" || exit 1

MODE="dev"
[ "${1:-}" = "prod" ] && MODE="prod"

say() { printf '\033[1;36m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
err() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; }

echo ""
echo "============================================================"
echo "  SubtitleOS - one-click launcher ($(uname -s))"
echo "  Local-first: no signup, no login, no cloud storage."
echo "============================================================"

# -------------------------------------------------------------
# 1. Node.js (auto-install via the system package manager)
# -------------------------------------------------------------
install_node() {
  say "Node.js not found - trying to install it automatically ..."
  if command -v apt-get >/dev/null 2>&1; then
    sudo apt-get update -y && sudo apt-get install -y nodejs npm || true
  elif command -v dnf >/dev/null 2>&1; then
    sudo dnf install -y nodejs npm || true
  elif command -v pacman >/dev/null 2>&1; then
    sudo pacman -S --noconfirm nodejs npm || true
  elif command -v zypper >/dev/null 2>&1; then
    sudo zypper install -y nodejs npm || true
  elif command -v apk >/dev/null 2>&1; then
    sudo apk add --no-cache nodejs npm || true
  elif command -v brew >/dev/null 2>&1; then
    brew install node || true
  fi
}

if ! command -v node >/dev/null 2>&1; then
  install_node
fi

if ! command -v node >/dev/null 2>&1; then
  err "Could not install Node.js automatically."
  echo "    Please install Node.js 20 or newer (https://nodejs.org) and run this script again."
  echo "    Debian/Ubuntu tip:"
  echo "      curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -"
  echo "      sudo apt-get install -y nodejs"
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 20 ]; then
  err "SubtitleOS needs Node.js 20 or newer (found: $(node -v 2>/dev/null))."
  echo "    Update Node.js from https://nodejs.org and run this script again."
  exit 1
fi
say "Node.js $(node -v) found."

# -------------------------------------------------------------
# 2. Project dependencies (auto-install on first run)
# -------------------------------------------------------------
if [ -d node_modules ]; then
  say "Dependencies already installed - skipping npm install."
else
  say "Installing dependencies - first run only, this can take a few minutes ..."
  npm install --no-audit --no-fund --loglevel=error || {
    err "npm install failed - check your internet connection and try again."
    exit 1
  }
fi

# -------------------------------------------------------------
# Browser opener: Chrome first, then sane fallbacks
# -------------------------------------------------------------
open_browser() {
  for b in google-chrome google-chrome-stable chromium chromium-browser; do
    if command -v "$b" >/dev/null 2>&1; then
      "$b" "$URL" >/dev/null 2>&1 &
      return 0
    fi
  done
  if [ "$(uname -s)" = "Darwin" ]; then
    open -a "Google Chrome" "$URL" >/dev/null 2>&1 || open "$URL"
  else
    xdg-open "$URL" >/dev/null 2>&1 || echo "    Please open $URL in your browser."
  fi
}

# -------------------------------------------------------------
# 3. Already running? Just open the browser.
# -------------------------------------------------------------
# curl -f fails on HTTP error statuses (4xx/5xx) instead of succeeding.
if curl -fsS -o /dev/null "http://127.0.0.1:$PORT"; then
  say "SubtitleOS is already running on $URL - opening your browser."
  open_browser
  exit 0
fi

# -------------------------------------------------------------
# 4. Start the app, then open the browser once it answers.
# -------------------------------------------------------------
SERVER_PID=""
cleanup() { [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null; }
trap cleanup EXIT INT TERM

if [ "$MODE" = "prod" ]; then
  say "Building the production bundle - this can take a few minutes ..."
  npm run build || { err "Production build failed."; exit 1; }
  say "Starting SubtitleOS (production mode) on $URL ..."
  say "Press Ctrl+C to stop."
  PORT="$PORT" node .output/server/index.mjs &
  SERVER_PID=$!
else
  say "Starting SubtitleOS (dev mode) on $URL ..."
  say "Your browser will open automatically. Press Ctrl+C to stop."
  npx vite dev --port "$PORT" --strictPort &
  SERVER_PID=$!
fi

# Wait for two consecutive successful responses ~1s apart: during the dev
# cold-start (dependencies still bundling) the server can answer early with
# a 500 — only a stable server is ready to open in the browser.
READY_STREAK=0
for _ in $(seq 1 600); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT"; then
    READY_STREAK=$((READY_STREAK + 1))
    if [ "$READY_STREAK" -ge 2 ]; then
      open_browser
      break
    fi
  else
    READY_STREAK=0
  fi
  sleep 1
done

wait "$SERVER_PID"
