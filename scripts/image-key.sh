#!/usr/bin/env bash
# Writes a project's image key to $IMAGE_KEYS_DIR/<project>: a hash of everything its container
# image is built from, so two commits with the same key would build the same image. images.yml uses
# it to reuse an image instead of building it again (see scripts/publish-images.sh).
#
# Usage: scripts/image-key.sh <project> <projectRoot>
# Run as each image project's `image-key` Nx target (nx.json's targetDefaults), never by hand: the
# key starts from the task hash Nx gives that target in NX_TASK_HASH, which covers the files its
# `inputs` name (in the project's project.json) and, for a JS project, its npm dependencies.
#
# A Rust project needs more than Nx can see. Its binary is built from its resolved dependency tree,
# which is only a slice of the workspace-wide Cargo.lock: naming Cargo.lock as an input would change
# every Rust image's key whenever any crate gains a dependency. So for a project with a Cargo.toml
# the key also covers:
#
# 1. `cargo tree` for the crate: every registry dependency with its exact version and enabled
#    features, i.e. exactly what Cargo.lock decides for this crate. `--target all` lists the
#    dependencies of every platform, so the result doesn't depend on the machine running it.
# 2. A SHA-256 of every tracked file of each workspace crate in that tree (the crate itself, which
#    holds its Dockerfile, and the `crates/` it uses), except `tests/`, which never reaches a binary.
#    This comes from Cargo, not from project.json's `implicitDependencies`, so a crate dependency a
#    project.json forgot to list is still covered.
#
# This runs in the target's command rather than as an Nx `runtime` input on purpose: Nx hashes a
# runtime input's stderr along with its stdout (parallel cargo runs print "Blocking waiting for file
# lock", giving a different key each run), and it hashes a failing command's error instead of
# failing, which would make every key the same and reuse a stale image. Here a failure fails the task.
#
# This script's own content is part of every key, so changing how keys are made never reuses an
# image made under the old rules.
set -euo pipefail
# Without this, bash runs $(...) without `set -e`, so a failing `cargo tree` inside one would still
# produce a key.
shopt -s inherit_errexit

project="${1:?usage: image-key.sh <project> <projectRoot>}"
project_root="${2:?usage: image-key.sh <project> <projectRoot>}"
: "${NX_TASK_HASH:?run this as the Nx image-key target, which sets NX_TASK_HASH}"
# Set by publish-images.sh, which reads the keys back from there.
keys_dir="${IMAGE_KEYS_DIR:?IMAGE_KEYS_DIR must be set (publish-images.sh sets it)}"

# Everything a Rust crate's release binary is built from, with paths relative to the workspace root
# so the output is the same on every machine. Assumes the crate is named like its Nx project, as
# every crate here is; `cargo tree -p` fails loudly if one isn't.
rust_inputs() {
  local crate="$1" root="$PWD" tree
  tree="$(cargo tree -p "$crate" --locked --edges normal,build --target all --prefix none --format '{p} {f}')"
  # A workspace crate prints as `name vX.Y.Z (/absolute/path)`, a registry crate without a path.
  # `(*)` marks a dependency already printed above; `sort -u` drops the repeat.
  printf '%s\n' "$tree" | sed -e 's| (\*)$||' -e "s|($root/|(|" | sort -u
  printf '%s\n' "$tree" | sed -n "s|.*($root/\([^)]*\)).*|\1|p" | sort -u | while read -r dir; do
    git ls-files -z -- "$dir" ":(exclude)$dir/tests" | sort -z | xargs -0 --no-run-if-empty sha256sum
  done
}

key_material() {
  printf 'nx %s\n' "$NX_TASK_HASH"
  printf 'script %s\n' "$(sha256sum < "$0")"
  if [ -f "$project_root/Cargo.toml" ]; then
    rust_inputs "$project"
  fi
}

# Computed in full before anything is written, so a failure leaves no key behind.
# sha256sum prints `<hash>  -`; keep the hash.
key="$(key_material | sha256sum | cut -d' ' -f1)"
mkdir -p "$keys_dir"
printf '%s\n' "$key" > "$keys_dir/$project"
echo "$project image key: $key"
