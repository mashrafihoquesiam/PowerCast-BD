#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
MONGO_PORT="${MONGO_PORT:-27017}"
MONGO_HOST="${MONGO_HOST:-127.0.0.1}"
MONGO_DBPATH="${MONGO_DBPATH:-}"
MONGOD_STARTED=0
BACKEND_PID=""
FRONTEND_PID=""

if [[ ! -x "$ROOT_DIR/backend/.venv/bin/uvicorn" ]]; then
  echo "Backend environment missing. Set up backend/.venv and install backend/requirements.txt first." >&2
  exit 1
fi

if [[ ! -d "$ROOT_DIR/frontend/node_modules" ]]; then
  echo "Frontend dependencies missing. Run 'cd frontend && npm ci' first." >&2
  exit 1
fi

if [[ -z "$MONGO_DBPATH" ]]; then
  BREW_PREFIX="$(brew --prefix 2>/dev/null || true)"
  for candidate in "${BREW_PREFIX:+$BREW_PREFIX/var/mongodb}" /opt/homebrew/var/mongodb /usr/local/var/mongodb; do
    if [[ -n "$candidate" && -f "$candidate/WiredTiger" ]]; then
      MONGO_DBPATH="$candidate"
      break
    fi
  done
  MONGO_DBPATH="${MONGO_DBPATH:-$ROOT_DIR/.local/mongodb}"
fi

MONGO_PIDFILE="$MONGO_DBPATH/powercast-bd.pid"
MONGO_LOGFILE="$MONGO_DBPATH/powercast-bd.log"

mongo_ready() {
  mongosh --quiet --host "$MONGO_HOST" --port "$MONGO_PORT" \
    --eval 'db.adminCommand({ping: 1}).ok' 2>/dev/null | grep -q '^1$'
}

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM

  for pid in "$FRONTEND_PID" "$BACKEND_PID"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  for pid in "$FRONTEND_PID" "$BACKEND_PID"; do
    if [[ -n "$pid" ]]; then
      wait "$pid" 2>/dev/null || true
    fi
  done

  if [[ "$MONGOD_STARTED" -eq 1 && -f "$MONGO_PIDFILE" ]]; then
    mongo_pid="$(cat "$MONGO_PIDFILE")"
    if kill -0 "$mongo_pid" 2>/dev/null; then
      kill "$mongo_pid"
    fi
  fi
  exit "$exit_code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if ! mongo_ready; then
  if ! command -v mongod >/dev/null 2>&1 || ! command -v mongosh >/dev/null 2>&1; then
    echo "MongoDB is not running. Install MongoDB Server and mongosh, or start it before running this script." >&2
    exit 1
  fi
  mkdir -p "$MONGO_DBPATH"
  mongod --dbpath "$MONGO_DBPATH" --bind_ip "$MONGO_HOST" --port "$MONGO_PORT" \
    --fork --logpath "$MONGO_LOGFILE" --pidfilepath "$MONGO_PIDFILE"
  MONGOD_STARTED=1
  for _ in {1..30}; do
    if mongo_ready; then
      break
    fi
    sleep 1
  done
  if ! mongo_ready; then
    echo "MongoDB did not become ready on $MONGO_HOST:$MONGO_PORT." >&2
    exit 1
  fi
fi

cd "$ROOT_DIR"
UPLOAD_DIR="$ROOT_DIR/backend/uploads" \
CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173" \
  "$ROOT_DIR/backend/.venv/bin/uvicorn" app.main:app --app-dir "$ROOT_DIR/backend" \
  --host 127.0.0.1 --port 8000 &
BACKEND_PID=$!

cd "$ROOT_DIR/frontend"
VITE_API_URL="http://localhost:8000/api" \
  "$ROOT_DIR/frontend/node_modules/.bin/vite" --host 0.0.0.0 --strictPort &
FRONTEND_PID=$!
cd "$ROOT_DIR"

wait_for_url() {
  local url="$1"
  local pid="$2"
  for _ in {1..60}; do
    if ! kill -0 "$pid" 2>/dev/null; then
      return 1
    fi
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

if ! wait_for_url "http://127.0.0.1:8000/api/health" "$BACKEND_PID"; then
  echo "Backend failed to start. Check its output above." >&2
  exit 1
fi
if ! wait_for_url "http://127.0.0.1:5173/" "$FRONTEND_PID"; then
  echo "Frontend failed to start. Check its output above." >&2
  exit 1
fi

echo "PowerCast BD is ready:"
echo "  Frontend:  http://localhost:5173"
echo "  API docs:  http://localhost:8000/docs"
echo "  API health: http://localhost:8000/api/health"
echo "Press Ctrl-C to stop the frontend and backend."

while kill -0 "$BACKEND_PID" 2>/dev/null && kill -0 "$FRONTEND_PID" 2>/dev/null; do
  sleep 1
done

echo "A PowerCast service stopped unexpectedly." >&2
exit 1
