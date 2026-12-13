#!/usr/bin/env bash
# reset_demo.sh — restore the victim repository to its baseline references.
#
# Restores main and the three demo/* branches to their baseline/* tags,
# closes open victim PRs, and deletes remote fix/proofloop-* branches.
# (M4 specification, docs/04_Membre4_Victime_AGENTS_QA.md section 6.)
#
# Required environment:
#   VICTIM_DIR    local clone of proofloop-victim-demo (with baseline tags)
#   VICTIM_SLUG   GitHub slug, e.g. hichamimlahi/proofloop-victim-demo
#
# Usage:
#   VICTIM_DIR=... VICTIM_SLUG=... bash scripts/reset_demo.sh --dry-run
#   VICTIM_DIR=... VICTIM_SLUG=... CONFIRM_RESET=YES bash scripts/reset_demo.sh
#
# WARNING: a live run force-pushes remote branches. Before any live run the
# operator must have set WEBHOOK_ENABLED=false on the M2 backend (common
# contracts, section 9.7), otherwise the force-pushes retrigger CI and may
# start phantom runs.
#
# Exit codes: 0 success (or successful dry-run), 1 validation/runtime
# failure, 2 usage error or missing live confirmation.
set -euo pipefail

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run)
      DRY_RUN=1
      ;;
    -h|--help)
      echo "Usage: VICTIM_DIR=<victim clone> VICTIM_SLUG=<owner/repo> bash scripts/reset_demo.sh [--dry-run]"
      echo "  --dry-run copies no remote mutation: it validates configuration and prints what would happen."
      echo "  A live run additionally requires CONFIRM_RESET=YES."
      exit 0
      ;;
    *)
      echo "ERROR: unknown argument: $arg" >&2
      echo "Usage: bash scripts/reset_demo.sh [--dry-run]" >&2
      exit 2
      ;;
  esac
done

die() {
  echo "ERROR: $*" >&2
  exit 1
}

info() {
  echo "$*"
}

lower() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]'
}

# Prints the lowercased owner/repo of a GitHub remote URL, or fails.
slug_from_remote_url() {
  local url="$1" rest=""
  url="${url%/}"
  case "$url" in
    https://github.com/*) rest="${url#https://github.com/}" ;;
    http://github.com/*)  rest="${url#http://github.com/}" ;;
    git@github.com:*)     rest="${url#git@github.com:}" ;;
    ssh://git@github.com/*) rest="${url#ssh://git@github.com/}" ;;
    *) return 1 ;;
  esac
  rest="${rest%.git}"
  lower "$rest"
}

baseline_tag_for() {
  printf 'baseline/%s' "${1//\//-}"
}

tag_commit_for() {
  local tag
  tag="$(baseline_tag_for "$1")"
  git rev-parse -q --verify "refs/tags/${tag}^{commit}"
}

FIX_BRANCHES=()
collect_fix_branches() {
  FIX_BRANCHES=()
  local raw line ref
  raw="$(git ls-remote --heads origin 'fix/proofloop-*')" \
    || die "failed to list remote fix/proofloop-* branches"
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    ref="${line#*refs/heads/}"
    [ "$ref" != "$line" ] && FIX_BRANCHES+=("$ref")
    true
  done <<< "$raw"
}

# 1. Required configuration -------------------------------------------------
[ -n "${VICTIM_DIR:-}" ] \
  || die "VICTIM_DIR is not set (path to the local proofloop-victim-demo clone)"
[ -n "${VICTIM_SLUG:-}" ] \
  || die "VICTIM_SLUG is not set (expected owner/repo, e.g. hichamimlahi/proofloop-victim-demo)"
[[ "$VICTIM_SLUG" =~ ^[^/[:space:]]+/[^/[:space:]]+$ ]] \
  || die "VICTIM_SLUG must have the form owner/repo (got: $VICTIM_SLUG)"
[ -d "$VICTIM_DIR" ] \
  || die "VICTIM_DIR does not exist or is not a directory: $VICTIM_DIR"
command -v git >/dev/null 2>&1 || die "git is not available in PATH"
git -C "$VICTIM_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1 \
  || die "VICTIM_DIR is not a Git working tree: $VICTIM_DIR"
command -v gh >/dev/null 2>&1 || die "gh (GitHub CLI) is not available in PATH"

cd "$VICTIM_DIR" || die "cannot cd into VICTIM_DIR: $VICTIM_DIR"

# 2. Expected remote identity ----------------------------------------------
remote_url="$(git remote get-url origin 2>/dev/null)" \
  || die "no 'origin' remote configured in VICTIM_DIR ($VICTIM_DIR)"
actual_slug="$(slug_from_remote_url "$remote_url")" \
  || die "remote origin is not a GitHub URL: $remote_url"
expected_slug="$(lower "$VICTIM_SLUG")"
[ "$actual_slug" = "$expected_slug" ] \
  || die "remote origin mismatch: expected github.com/$VICTIM_SLUG, got $remote_url"
info "Victim repository validated: $VICTIM_SLUG (origin: $remote_url)"

# 3. Mandatory confirmation for any live run --------------------------------
if [ "$DRY_RUN" -ne 1 ] && [ "${CONFIRM_RESET:-}" != "YES" ]; then
  echo "ERROR: refusing to run a live reset without CONFIRM_RESET=YES." >&2
  echo "Run with --dry-run to preview, or set CONFIRM_RESET=YES after checking:" >&2
  echo "  - the victim remote above is the correct repository;" >&2
  echo "  - your GitHub account has write access to it;" >&2
  echo "  - branch protection permits the force-pushes and deletions;" >&2
  echo "  - M2 has set WEBHOOK_ENABLED=false on the backend." >&2
  exit 2
fi

if [ "$DRY_RUN" -eq 1 ]; then
  info "Mode: DRY-RUN (no remote mutations will be performed)"
else
  info "Mode: LIVE RESET"
fi
info "WARNING: set WEBHOOK_ENABLED=false on the backend before a live reset."
info "Fetching latest remote references and tags..."
git fetch origin --prune --tags --force \
  || die "git fetch failed for origin in $VICTIM_DIR"

# 4. Baseline tags and remote branches must exist before anything changes --
BRANCHES=(main demo/bug-app demo/bug-docker demo/bug-security)
for b in "${BRANCHES[@]}"; do
  tag="$(baseline_tag_for "$b")"
  commit="$(tag_commit_for "$b")" \
    || die "missing baseline tag: $tag (required for branch $b)"
  git rev-parse -q --verify "refs/remotes/origin/${b}" >/dev/null \
    || die "missing remote branch: origin/$b"
  info "  $b <- $tag ($commit)"
done

# 5. Read-only inventory: open PRs and fix/proofloop-* branches -------------
open_prs="$(gh pr list -R "$VICTIM_SLUG" --state open --json number --jq '.[].number')" \
  || die "failed to list open PRs on $VICTIM_SLUG"
collect_fix_branches

# 6. Dry-run: report the plan, mutate nothing -------------------------------
if [ "$DRY_RUN" -eq 1 ]; then
  info "DRY-RUN plan:"
  if [ -n "$open_prs" ]; then
    info "  PRs that would be closed:"
    while IFS= read -r n; do
      [ -n "$n" ] || continue
      info "    PR #$n"
    done <<< "$open_prs"
  else
    info "  PRs that would be closed: none open"
  fi
  info "  Branches that would be force-pushed to their baseline commits:"
  for b in "${BRANCHES[@]}"; do
    tag="$(baseline_tag_for "$b")"
    info "    $b <- $tag ($(tag_commit_for "$b"))"
  done
  if [ "${#FIX_BRANCHES[@]}" -gt 0 ]; then
    info "  Remote fix branches that would be deleted:"
    for b in "${FIX_BRANCHES[@]}"; do
      info "    $b"
    done
  else
    info "  Remote fix branches that would be deleted: none"
  fi
  info "Dry-run complete. This is NOT a live reset; no remote mutations were performed."
  exit 0
fi

# 7. Live reset ---------------------------------------------------------------
info "Closing open PRs on $VICTIM_SLUG..."
pr_close_failed=0
if [ -n "$open_prs" ]; then
  while IFS= read -r n; do
    [ -n "$n" ] || continue
    info "  Closing PR #$n..."
    if ! gh pr close "$n" -R "$VICTIM_SLUG"; then
      echo "WARNING: failed to close PR #$n" >&2
      pr_close_failed=1
    fi
  done <<< "$open_prs"
fi
[ "$pr_close_failed" -eq 0 ] \
  || die "one or more PRs could not be closed; aborting before any force-push"

info "Force-pushing baseline tags to remote branches..."
for b in "${BRANCHES[@]}"; do
  tag="$(baseline_tag_for "$b")"
  info "  $b <- $tag ($(tag_commit_for "$b"))"
  git push origin --force "refs/tags/${tag}:refs/heads/${b}" \
    || die "force-push failed for branch $b (tag $tag)"
done

collect_fix_branches
info "Deleting remote fix/proofloop-* branches..."
if [ "${#FIX_BRANCHES[@]}" -gt 0 ]; then
  for b in "${FIX_BRANCHES[@]}"; do
    info "  Deleting $b..."
    git push origin --delete "$b" \
      || die "failed to delete remote branch $b"
  done
else
  info "  none found"
fi

info "Demo reset complete. Run this script between rehearsals, with WEBHOOK_ENABLED=false during the reset."
