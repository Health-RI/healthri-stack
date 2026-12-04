#!/usr/bin/env bash
# Publishes the container image of every project with an Nx `docker-push` target, building only
# the images whose inputs no image in the registry was built from yet. Run by images.yml.
#
# Usage: scripts/publish-images.sh [--changed-only]
#
# Environment:
#   IMAGE_REGISTRY  e.g. ghcr.io/health-ri (required)
#   IMAGE_TAG       the full commit SHA being published (required)
#   LATEST_TAG      optional: a moving tag naming the image last published from this branch
#                   (images.yml sets `main` on main). --changed-only compares against it.
#
# Each project's image key (scripts/image-key.sh) is a hash of everything its image is built from.
# Every image built here is pushed as <project>:<IMAGE_TAG> and also as <project>:key-<key>, so for
# each project:
#
# - <project>:<IMAGE_TAG> already exists: skipped, never rebuilt or overwritten (a re-run, or a
#   manual run on a commit that was already published).
# - --changed-only, and <project>:<LATEST_TAG> is the image for this key: the image is the same as
#   the one last published, so the commit gets no tag for it. deploy-test.yml redeploys exactly the
#   projects that have a <project>:<IMAGE_TAG> image, so an unchanged app is not redeployed.
# - <project>:key-<key> exists (the inputs are back to what an earlier commit had, or a manual run
#   for a commit whose images were never tagged): that image is pulled and tagged
#   <project>:<IMAGE_TAG>, instead of being built again.
# - Otherwise the image is built and pushed with `nx run <project>:docker-push`, then also tagged
#   with its key.
#
# Then, if LATEST_TAG is set, <project>:<LATEST_TAG> is moved to the image just published.
#
# The tags are moved with docker pull/tag/push rather than `docker buildx imagetools create`,
# because that wraps a single image in a new index with a different digest, and the --changed-only
# comparison below compares digests.
set -euo pipefail
shopt -s inherit_errexit

: "${IMAGE_REGISTRY:?IMAGE_REGISTRY must be set}"
: "${IMAGE_TAG:?IMAGE_TAG must be set}"
latest_tag="${LATEST_TAG:-}"

changed_only=false
case "${1:-}" in
  --changed-only) changed_only=true ;;
  '') ;;
  *)
    echo "usage: publish-images.sh [--changed-only]" >&2
    exit 2
    ;;
esac
if $changed_only && [ -z "$latest_tag" ]; then
  echo "--changed-only needs LATEST_TAG: the tag of the image to compare against" >&2
  exit 2
fi

# The digest of an image in the registry, or nothing if it doesn't exist.
digest() {
  docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' 2> /dev/null | jq -r '.digest' || true
}

# Gives an image that is already in the registry another tag there.
retag() {
  docker pull --quiet "$1" > /dev/null
  docker tag "$1" "$2"
  docker push --quiet "$2" > /dev/null
}

# The JSON array is the last line (as in ci-nx.sh, a pnpm warning can come before it).
projects="$(pnpm -s nx show projects -t docker-push --json | tail -n 1 | jq -r 'join(",")')"
echo "Image projects: $projects"
rm -rf dist/image-keys
pnpm nx run-many -t image-key --projects="$projects"

for project in ${projects//,/ }; do
  key="$(cat "dist/image-keys/$project")"
  image="$IMAGE_REGISTRY/$project"
  commit_ref="$image:$IMAGE_TAG"
  key_ref="$image:key-$key"
  key_digest="$(digest "$key_ref")"

  if [ -n "$(digest "$commit_ref")" ]; then
    echo "::notice::$commit_ref already exists; skipped."
    continue
  fi

  if $changed_only && [ -n "$key_digest" ] && [ "$(digest "$image:$latest_tag")" = "$key_digest" ]; then
    echo "::notice::$project is unchanged since $image:$latest_tag; not published for this commit."
    continue
  fi

  if [ -n "$key_digest" ]; then
    echo "::notice::$project: reusing $key_ref, built earlier from the same inputs."
    retag "$key_ref" "$commit_ref"
  else
    echo "$project: no image built from these inputs yet; building it."
    pnpm nx run "$project:docker-push"
    # docker-push pushed the commit tag; the key tag points at the very same image.
    docker tag "$commit_ref" "$key_ref"
    docker push --quiet "$key_ref" > /dev/null
  fi

  if [ -n "$latest_tag" ]; then
    retag "$commit_ref" "$image:$latest_tag"
  fi
done
