#!/usr/bin/env bash
# author: 0xWulf
# description: Smoke test dist/index.js in an isolated npm ci --omit=dev --ignore-scripts directory against PostgreSQL
# date modified: 2026-12-26

set -euo pipefail

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL must be set for prod-install-smoke.sh" >&2
  exit 2
fi

if [ ! -f "dist/index.js" ] || [ ! -d "dist/public" ]; then
  echo "ERROR: dist/index.js and dist/public must exist (run npm run build first)" >&2
  exit 2
fi

if grep -Eq '^[[:space:]]*import[[:space:]].*from[[:space:]]+["'\''](vite|@vitejs/)' dist/index.js; then
  echo "ERROR: dist/index.js contains a static import of vite or @vitejs/*" >&2
  exit 1
fi

node scripts/check-prod-bundle.mjs

SMOKE_PORT="${SMOKE_PORT:-13105}"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cpw-prod-smoke-XXXXXX")"
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

cp package.json package-lock.json "$TMP_DIR/"
cp -R dist "$TMP_DIR/dist"

(
  cd "$TMP_DIR"
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund
)

mkdir -p "$TMP_DIR/logs"
(
  cd "$TMP_DIR"
  NODE_ENV=test \
    HOST=127.0.0.1 \
    PORT="$SMOKE_PORT" \
    DATABASE_URL="$DATABASE_URL" \
    LOG_DIR="$TMP_DIR/logs" \
    VITE_FIREBASE_PROJECT_ID="${VITE_FIREBASE_PROJECT_ID:-codepatchwork-ci}" \
    node dist/index.js
) > "$TMP_DIR/server.log" 2>&1 &
SERVER_PID=$!

HEALTH_BODY=""
for _ in $(seq 1 30); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "ERROR: Production server exited prematurely under --omit=dev:" >&2
    cat "$TMP_DIR/server.log" >&2
    exit 1
  fi
  if HEALTH_BODY="$(curl -fsS "http://127.0.0.1:${SMOKE_PORT}/api/health" 2>/dev/null)"; then
    break
  fi
  sleep 0.5
done

if [ -z "$HEALTH_BODY" ]; then
  echo "ERROR: Timed out waiting for http://127.0.0.1:${SMOKE_PORT}/api/health" >&2
  cat "$TMP_DIR/server.log" >&2
  exit 1
fi

echo "Health response: ${HEALTH_BODY}"
case "$HEALTH_BODY" in
  *'"status":"healthy"'*'"database":"connected"'*)
    echo "prod-install-smoke: PASS"
    ;;
  *)
    echo "ERROR: Unexpected /api/health payload: ${HEALTH_BODY}" >&2
    cat "$TMP_DIR/server.log" >&2
    exit 1
    ;;
esac
