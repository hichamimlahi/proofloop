#!/usr/bin/env bash
# Validate a repair against its original victim-branch commit.
# Usage: security_gate.sh <repoDir> <baselineSha>
# Exit codes: 0 allowed, 40 policy violation.

REPO="${1:?usage: security_gate.sh <repoDir> <baselineSha>}"
BASELINE="${2:?usage: security_gate.sh <repoDir> <baselineSha>}"

if ! cd "$REPO"; then
  echo "[GATE] VIOLATION: repository directory not found: $REPO"
  exit 40
fi
if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "[GATE] VIOLATION: repository has no usable Git work tree"
  exit 40
fi
if ! git rev-parse --verify --quiet "${BASELINE}^{commit}" >/dev/null; then
  echo "[GATE] VIOLATION: baseline is not a valid commit: $BASELINE"
  exit 40
fi

VIOLATIONS=0
fail() {
  echo "[GATE] VIOLATION: $1"
  VIOLATIONS=$((VIOLATIONS + 1))
}

# Only tracked modifications to these exact paths are permitted. Disable rename
# detection so a rename is reported as a deletion plus an addition and rejected.
while IFS="$(printf '\t')" read -r status path; do
  [ -n "$status" ] || continue
  if [ "$status" != M ]; then
    fail "added, deleted, renamed, or type-changed path is forbidden: $path ($status)"
  elif [ "$path" != "src/app.js" ] && [ "$path" != "Dockerfile" ]; then
    fail "only src/app.js and Dockerfile may change: $path"
  fi
done <<EOF
$(git diff --name-status --no-renames "$BASELINE" -- 2>/dev/null)
EOF

# Reject untracked and ignored files. Inspect both queries because Git reports
# ignored paths separately when --ignored is selected.
UNTRACKED="$(git ls-files --others --exclude-standard --full-name 2>/dev/null)
$(git ls-files --others --ignored --exclude-standard --full-name 2>/dev/null)"
UNTRACKED="$(printf '%s\n' "$UNTRACKED" | sed '/^$/d' | sort -u)"
if [ -n "$UNTRACKED" ]; then
  while IFS= read -r path; do
    [ -n "$path" ] && fail "new (including ignored) file is forbidden: $path"
  done <<EOF
$UNTRACKED
EOF
fi

# Any mode delta is forbidden, including executable-bit changes. Raw diff also
# exposes symlinks (mode 120000) and type changes without parsing filenames.
while IFS= read -r raw; do
  [ -n "$raw" ] || continue
  header="${raw%%$'\t'*}"
  set -- $header
  old_mode="${1#:}"
  new_mode="$2"
  path="${raw#*$'\t'}"
  if [ "$old_mode" != "$new_mode" ]; then
    fail "file mode change is forbidden: $path ($old_mode -> $new_mode)"
  fi
  if [ "$old_mode" = 120000 ] || [ "$new_mode" = 120000 ] || [ -L "$path" ]; then
    fail "symlink changes are forbidden: $path"
  fi
done <<EOF
$(git diff --raw --no-renames "$BASELINE" -- 2>/dev/null)
EOF

SECRET_RE='(sk-[A-Za-z0-9_-]{16,})|(AKIA[0-9A-Z]{16})|(github_pat_[A-Za-z0-9_]{20,})|(PASSWORD[[:space:]]*=)|(SECRET_KEY[[:space:]]*=)'
ADDED_LINES="$(git diff --no-ext-diff --unified=0 "$BASELINE" -- src/app.js Dockerfile 2>/dev/null | grep -E '^[+]([^+]|$)' || true)"
if printf '%s\n' "$ADDED_LINES" | grep -Eq "$SECRET_RE"; then
  fail "hard-coded secret detected in added lines"
fi

if [ -f Dockerfile ]; then
  if grep -Eiq '^[[:space:]]*(ENV|ARG)[[:space:]]+[A-Za-z_]*(KEY|PASSWORD|SECRET|TOKEN)[A-Za-z_]*=' Dockerfile; then
    fail "hard-coded secret in Dockerfile (ENV/ARG)"
  fi
  if grep -Eiq '^[[:space:]]*COPPY([[:space:]]|$)' Dockerfile; then
    fail "invalid Dockerfile instruction COPPY"
  fi

  LAST_USER="$(awk 'toupper($1) == "USER" { user=$2 } END { print user }' Dockerfile | tr '[:upper:]' '[:lower:]')"
  case "$LAST_USER" in
    ""|root|0|root:*|0:*)
      fail "Dockerfile must end with a non-root USER directive"
      ;;
  esac
else
  fail "Dockerfile not found"
fi

if [ "$VIOLATIONS" -gt 0 ]; then
  exit 40
fi
echo "[GATE] OK"
exit 0
