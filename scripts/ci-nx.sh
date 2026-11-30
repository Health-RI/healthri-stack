#!/usr/bin/env bash
# Runs Nx targets the way CI wants them: only what a pull request affects, everything otherwise.
#
# Usage: scripts/ci-nx.sh "<targets>" [extra nx args...]    e.g. scripts/ci-nx.sh "lint test" --projects=tag:type:rust
#
# On a pull request this is `nx affected` against the branch's target branch, so a PR that touches
# one app only checks that app and what depends on it. On a push to main and on a manual run it is
# `nx run-many`, which checks everything: main's runs are what fill the caches that PR runs restore.
# Which files count as "affecting" a project is decided by nx.json's `sharedGlobals`, not here.
#
# GITHUB_EVENT_NAME and GITHUB_BASE_REF are set by GitHub Actions itself.
set -euo pipefail

targets="${1:?usage: ci-nx.sh \"<targets>\" [nx args...]}"
shift

# $targets is deliberately unquoted: it is a space-separated list that nx takes as separate words.
# shellcheck disable=SC2086
if [ "${GITHUB_EVENT_NAME:-}" = "pull_request" ]; then
  exec pnpm nx affected -t $targets --base="origin/${GITHUB_BASE_REF:?GITHUB_BASE_REF must be set on a pull request}" "$@"
else
  exec pnpm nx run-many -t $targets "$@"
fi
