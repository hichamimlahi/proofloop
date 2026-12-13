#!/usr/bin/env bash
# Usage: sandbox_runner.sh <repoDir> [runId]
# Exit codes: 0 success, 10 build failure, 11 transient Docker/network failure,
# 20 test failure, 30 test timeout.

if [ "$#" -lt 1 ] || [ -z "$1" ]; then
  echo "repository directory is required"
  exit 10
fi

REPO=$1
RID=manual
if [ "$#" -ge 2 ] && [ -n "$2" ]; then RID=$2; fi
if [[ ! "$RID" =~ ^[A-Za-z0-9-]+$ ]]; then
  echo "invalid run id"
  exit 10
fi

IMG=proofloop-sandbox
CTN=proofloop-ctn-$RID
if [ -z "$TEST_CMD" ]; then TEST_CMD='npm test'; fi
if [ -z "$DOCKERFILE" ]; then DOCKERFILE=Dockerfile; fi

cd "$REPO" || { echo "repository not found: $REPO"; exit 10; }
if ! docker info >/dev/null 2>&1; then
  echo "Docker daemon unavailable"
  exit 11
fi

BUILD_LOG=$(mktemp) || exit 11
TEST_LOG=
cleanup() {
  if [ -n "$TEST_LOG" ]; then rm -f "$TEST_LOG"; fi
  rm -f "$BUILD_LOG"
}
trap cleanup EXIT

# Build may use the network to fetch dependencies. Keep this image tag fixed for cache reuse.
docker build --progress=plain -f "$DOCKERFILE" -t "$IMG" . >"$BUILD_LOG" 2>&1
BUILD_RC=$?
if [ "$BUILD_RC" -ne 0 ]; then
  tail -n 50 "$BUILD_LOG"
  if grep -Eqi 'could not resolve|temporary failure in name resolution|TLS handshake timeout|i/o timeout|connection reset|EAI_AGAIN|ETIMEDOUT|ECONNRESET|toomanyrequests' "$BUILD_LOG"; then
    exit 11
  fi
  exit 10
fi

TEST_LOG=$(mktemp) || exit 11
# Tests run without network and with bounded resources.
timeout 60 docker run --rm --name "$CTN" --network=none --memory=512m --cpus=1 "$IMG" sh -lc "$TEST_CMD" >"$TEST_LOG" 2>&1
TEST_RC=$?
# timeout can kill the Docker client while leaving the container behind.
docker rm -f "$CTN" >/dev/null 2>&1
tail -n 50 "$TEST_LOG"
if [ "$TEST_RC" -eq 124 ]; then
  echo "[SANDBOX] tests timed out after 60 seconds"
  exit 30
fi
if [ "$TEST_RC" -ne 0 ]; then exit 20; fi
exit 0
