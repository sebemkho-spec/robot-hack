#!/usr/bin/env bash
# Automated browser checks for Gorino Robot Battle, using two pretend robots.
#
#   python3 -m venv .venv && source .venv/bin/activate
#   pip install playwright && python -m playwright install chromium
#   bash tests/run_tests.sh
#
# Needs Node.js 18+, Python 3 with Playwright, and openssl. Uses ports 8080-8082,
# 8443-8444, 9001-9002 and 9101-9102, so stop the game and demo first.
# Set CHROME=/path/to/chrome to use your own Chrome instead of Playwright's.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${TMPDIR:-/tmp}/gorino-tests"
mkdir -p "$OUT"
pids=()

stop_all() {
  for pid in "${pids[@]}"; do kill "$pid" 2> /dev/null || true; done
  pids=()
  sleep 1
}
trap stop_all EXIT

start() {
  "$@" >> "$OUT/servers.log" 2>&1 &
  pids+=($!)
}

start_game() {
  start node mock/mock-console.mjs --port 9001 --name Red
  start node mock/mock-console.mjs --port 9002 --name Blue
  sleep 1
  start node server.mjs --red http://127.0.0.1:9001 --blue http://127.0.0.1:9002
  sleep 1
}

echo "== Game checks (screenshots go to $OUT)"
start_game
python3 tests/test_game.py "$OUT"
stop_all

echo
echo "== Checks behind an HTTPS front end that blocks live updates (like Colab)"
start_game
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$OUT/key.pem" -out "$OUT/cert.pem" \
  -days 2 -subj "/CN=localhost" 2> /dev/null
start node tests/https-front-end.mjs 8443 8081 "$OUT"
start node tests/https-front-end.mjs 8444 8080 "$OUT"
sleep 1.5
python3 tests/test_front_end.py
