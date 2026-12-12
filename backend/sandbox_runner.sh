#!/usr/bin/env bash
# Usage: sandbox_runner.sh <repoDir> <runId>
# Exit codes: 0 success, 10 build failure, 11 infrastructure, 20 test failure,
#             30 test timeout (60 seconds).

REPO="${1:?usage: sandbox_runner.sh <repoDir> <runId>}"
RID="${2:-manual}"
IMG="proofloop-sandbox" # Stable tag keeps Docker's build cache.
CTN="proofloop-ctn-${RID}"
TEST_CMD="${TEST_CMD:-npm test}"

if ! cd "$REPO"; then
  echo "[SANDBOX] Repository directory not found: $REPO"
  exit 10
fi
REPO="$(pwd -P)"

if ! docker info >/dev/null 2>&1; then
  echo "[SANDBOX] Docker daemon unavailable"
  exit 11
fi

BUILD_LOG="$(mktemp)" || { echo "[SANDBOX] Cannot create build log"; exit 11; }
if ! docker build --progress=plain -f Dockerfile -t "$IMG" . >"$BUILD_LOG" 2>&1; then
  tail -n 50 "$BUILD_LOG"
  if grep -Eiq 'could not resolve|temporary failure in name resolution|TLS handshake timeout|i/o timeout|connection reset|EAI_AGAIN|ETIMEDOUT|ECONNRESET|toomanyrequests|Cannot connect to the Docker daemon|error during connect|context deadline exceeded|client\.timeout exceeded' "$BUILD_LOG"; then
    rm -f "$BUILD_LOG"
    exit 11
  fi
  rm -f "$BUILD_LOG"
  exit 10
fi
rm -f "$BUILD_LOG"

if [ ! -d "$REPO/tests" ]; then
  echo "[SANDBOX] Reference tests directory not found: $REPO/tests"
  exit 11
fi
if ! command -v timeout >/dev/null 2>&1; then
  echo "[SANDBOX] GNU timeout is required (install coreutils on macOS)"
  exit 11
fi

TEST_LOG="$(mktemp)" || { echo "[SANDBOX] Cannot create test log"; exit 11; }
# Reference tests replace the image's tests and cannot be changed by the container.
# The fixed Node image uses uid 1000 for its unprivileged `node` user.
# TEST_CMD is intentionally word-split to support a command and its arguments.
# shellcheck disable=SC2086
timeout --signal=TERM --kill-after=5s 60s docker run --rm --name "$CTN" \
  --user 1000:1000 --network=none --memory=512m --cpus=1 \
  --mount "type=bind,src=$REPO/tests,dst=/app/tests,readonly" \
  "$IMG" $TEST_CMD >"$TEST_LOG" 2>&1
RC=$?

# GNU timeout can kill its client before Docker removes the container.
docker rm -f "$CTN" >/dev/null 2>&1 || true
tail -n 50 "$TEST_LOG"

if [ "$RC" -eq 124 ] || [ "$RC" -eq 137 ]; then
  rm -f "$TEST_LOG"
  echo "[SANDBOX] Tests exceeded the 60 second timeout"
  exit 30
fi
if [ "$RC" -ne 0 ]; then
  if grep -Eiq 'Cannot connect to the Docker daemon|error during connect|failed to create shim task|no such image' "$TEST_LOG"; then
    rm -f "$TEST_LOG"
    exit 11
  fi
  rm -f "$TEST_LOG"
  exit 20
fi
rm -f "$TEST_LOG"
exit 0
