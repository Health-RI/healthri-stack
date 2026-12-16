#!/usr/bin/env bash
# Runs Nx targets the way CI wants them: only what a pull request affects, everything otherwise.
#
# Usage: scripts/ci-nx.sh "<targets>" [project filter and nx args...]
#   e.g. scripts/ci-nx.sh "lint test" --projects=tag:type:rust
#        scripts/ci-nx.sh "lint test" --exclude=tag:type:rust
#
# On a pull request it first asks `nx show projects --affected` against the target branch which
# projects the change touches (with the same --projects/--exclude filter), then runs the targets for
# exactly those with `nx run-many`: a PR that touches one app only checks that app and what depends
# on it. `nx affected` is not used because it has no --projects filter, and without one the Rust and
# JS jobs could not each take their own half. On a push to main and on a manual run it is a plain
# `nx run-many`, which checks everything: main's runs are what fill the caches PR runs restore.
# Which files count as "affecting" a project is decided by nx.json's `sharedGlobals`, not here.
#
# CI_NX_PREPARE, when set, is a shell command run once just before the targets, and only when there
# is something to run: a job that needs a service for a few projects (a database, say) starts it
# there, so a pull request that touches none of them does not pay for it.
#
# GITHUB_EVENT_NAME and GITHUB_BASE_REF are set by GitHub Actions itself.
set -euo pipefail

targets="${1:?usage: ci-nx.sh \"<targets>\" [nx args...]}"
shift

prepare() {
  if [ -n "${CI_NX_PREPARE:-}" ]; then
    bash -c "$CI_NX_PREPARE"
  fi
}

# $targets is deliberately unquoted: it is a space-separated list that nx takes as separate words.
# shellcheck disable=SC2086
if [ "${GITHUB_EVENT_NAME:-}" = "pull_request" ]; then
  base="origin/${GITHUB_BASE_REF:?GITHUB_BASE_REF must be set on a pull request}"
  # Only --projects and --exclude select projects; the rest of "$@" (e.g. --skip-nx-cache) is for
  # run-many alone, so split them here.
  filters=()
  rest=()
  for arg in "$@"; do
    case "$arg" in
      --projects=* | --exclude=*) filters+=("$arg") ;;
      *) rest+=("$arg") ;;
    esac
  done
  # `show projects` prints a JSON array of names when its output is not a terminal (--sep is then
  # ignored); strip the brackets and quotes to get the comma-separated list run-many takes. Project
  # names contain none of those characters.
  affected="$(pnpm --silent nx show projects --affected --base="$base" --json "${filters[@]}" | tail -n 1 | tr -d '[]"')"
  if [ -z "$affected" ]; then
    echo "No project in this selection is affected by the change; nothing to run for: $targets"
    exit 0
  fi
  prepare
  exec pnpm nx run-many -t $targets --projects="$affected" "${rest[@]}"
else
  prepare
  exec pnpm nx run-many -t $targets "$@"
fi
