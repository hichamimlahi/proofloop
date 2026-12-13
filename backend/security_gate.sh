#!/usr/bin/env bash
# Usage: security_gate.sh <repoDir>
# Exit codes: 0 clean, 40 one or more policy/security violations.

if [ "$#" -lt 1 ] || [ -z "$1" ]; then
  echo "[GATE] VIOLATION: repository directory is required"
  exit 40
fi
REPO=$1
DOCKERFILE="$DOCKERFILE"
if [ -z "$DOCKERFILE" ]; then DOCKERFILE=Dockerfile; fi
cd "$REPO" || { echo "[GATE] VIOLATION: repository not found"; exit 40; }
if ! git rev-parse --verify HEAD >/dev/null 2>&1; then
  echo "[GATE] VIOLATION: repository has no valid HEAD"
  exit 40
fi

VIOLATIONS=0
fail() {
  echo "[GATE] VIOLATION: $1"
  VIOLATIONS=$((VIOLATIONS + 1))
}

# Inspect untracked files without changing the repository index.
UNTRACKED=$(git ls-files --others --exclude-standard)
CHANGED=$( { git diff HEAD --name-only; printf '%s\n' "$UNTRACKED"; } | sed '/^$/d' | sort -u )

# Check added lines only; do not print the secret-bearing line itself.
if {
  git diff HEAD -U0 --no-ext-diff | grep -E '^\+[^+]' || true
  while IFS= read -r -d '' file; do
    [ -f "$file" ] && cat -- "$file"
  done < <(git ls-files --others --exclude-standard -z)
} | grep -Eqi '(sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|npm_[A-Za-z0-9]{30,}|AIza[0-9A-Za-z_-]{30,}|ya29\.[0-9A-Za-z_-]{20,}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|PASSWORD[[:space:]]*=|SECRET_KEY[[:space:]]*=)'; then
  fail "hard-coded secret detected in added lines"
fi

# Check the complete Dockerfile, including pre-existing instructions.
if [ -f "$DOCKERFILE" ]; then
  if grep -Eiq '^(ENV|ARG)[[:space:]]+[A-Za-z_]*(KEY|PASSWORD|SECRET|TOKEN)[A-Za-z_]*=' "$DOCKERFILE"; then
    fail "hard-coded secret in $DOCKERFILE"
  fi
  LAST_USER=$(grep -Ei '^USER[[:space:]]+' "$DOCKERFILE" | tail -n 1 | awk '{print $2}')
  case "$LAST_USER" in
    ""|root|0|root:*|0:*|*:root|*:0) fail "$DOCKERFILE must use a non-root USER" ;;
  esac
else
  fail "$DOCKERFILE is missing"
fi

# Tests, CI, and agent policy files are protected against edits, deletions, and new files.
PROTECTED='(^|/)(tests?|__tests__)/|\.(test|spec)\.[cm]?[jt]sx?$|^\.github/workflows/|(^|/)AGENTS\.md$'
if printf '%s\n' "$CHANGED" | grep -Eq "$PROTECTED"; then
  FILES=$(printf '%s\n' "$CHANGED" | grep -E "$PROTECTED" | tr '\n' ' ')
  fail "protected test/CI/policy file changed: $FILES"
fi

# Reject changes to any package's npm test command, including newly added manifests.
PACKAGE_FILES=$(printf '%s\n' "$CHANGED" | grep -E '(^|/)package\.json$' || true)
while IFS= read -r file; do
  [ -n "$file" ] || continue
  if git ls-files --error-unmatch -- "$file" >/dev/null 2>&1; then
    DIFF_CONTENT=$(git diff HEAD -U0 -- "$file")
  else
    DIFF_CONTENT=$(sed 's/^/+/' -- "$file")
  fi
  if printf '%s\n' "$DIFF_CONTENT" | grep -Eq '^[+-].*"test"[[:space:]]*:'; then
    fail "the npm test script was changed in $file"
  fi
done <<< "$PACKAGE_FILES"

if [ "$VIOLATIONS" -gt 0 ]; then exit 40; fi
echo "[GATE] OK"
exit 0