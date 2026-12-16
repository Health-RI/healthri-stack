#!/usr/bin/env bash
# Publishes the container image of every project with an Nx `docker-push` target, building only
# the images whose inputs no image in the registry was built from yet. Run by images.yml.
#
# Environment:
#   IMAGE_REGISTRY  e.g. ghcr.io/health-ri (required)
#   IMAGE_TAG       the full commit SHA being published (required)
#   LATEST_TAG      optional, set only for the head of main (images.yml sets `main`): the moving
#                   tag naming the image last published from main. Only a run with it set records
#                   images by key, so a manual run on an unreviewed branch can never supply an image
#                   that main later reuses.
#   CHANGED_ONLY    optional, `true` on a push: give the commit no image for a project whose image
#                   is the one <project>:<LATEST_TAG> already names. Requires LATEST_TAG.
#
# Each project's image key (scripts/image-key.sh) is a hash of everything its image is built from.
# For each project, in a first pass:
#
# - <project>:<IMAGE_TAG> already exists: nothing is built or overwritten (a re-run, or a manual run
#   on a commit that was already published). The second pass still runs for it.
# - CHANGED_ONLY, and <project>:<LATEST_TAG> is the image for this key: the commit gets no image.
#   deploy-test.yml redeploys exactly the projects with a <project>:<IMAGE_TAG> image, so an
#   unchanged app is not redeployed.
# - <project>:key-<key> exists (the inputs are back to what an earlier main commit had, or a manual
#   run for a commit whose images were never tagged): that image is tagged <project>:<IMAGE_TAG>
#   instead of being built again.
# - Otherwise `nx run <project>:docker-push` builds and pushes <project>:<IMAGE_TAG>.
#
# Only once every project has succeeded, and only with LATEST_TAG, a second pass tags each image the
# commit has as <project>:key-<key> and moves <project>:<LATEST_TAG> to it. Moving the latest tags
# earlier would be wrong: if one project failed, the run fails and deploy-test.yml deploys nothing,
# yet the projects already done would count as unchanged on the next commit and never be deployed.
# A re-run of the same commit repairs both tags, since projects whose commit image exists take part.
#
# Tags are copied with docker pull/tag/push, not `docker buildx imagetools create`, which wraps a
# single image in a new index with a different digest; the CHANGED_ONLY check compares digests.
# This keeps the digest only for a single-platform image as plain `docker build` makes it. A
# multi-platform or attested image would get a new digest per tag, and CHANGED_ONLY would then
# never find a project unchanged (it would rebuild nothing, but redeploy every app).
set -euo pipefail
shopt -s inherit_errexit

: "${IMAGE_REGISTRY:?IMAGE_REGISTRY must be set}"
: "${IMAGE_TAG:?IMAGE_TAG must be set}"
latest_tag="${LATEST_TAG:-}"
changed_only="${CHANGED_ONLY:-false}"

# Where each project's image-key target writes its key; scripts/image-key.sh reads it from here.
export IMAGE_KEYS_DIR=dist/image-keys
# The tag prefix that marks an image as the one built for a key.
readonly KEY_TAG_PREFIX=key-

if [ "$changed_only" = true ] && [ -z "$latest_tag" ]; then
  echo "CHANGED_ONLY needs LATEST_TAG: the tag of the image to compare against" >&2
  exit 2
fi

# Gives an image that is already in the registry another tag there, unless it already has it.
retag() {
  local from="$1" to="$2" from_digest to_digest
  from_digest="$(scripts/image-digest.sh "$from")"
  to_digest="$(scripts/image-digest.sh "$to")"
  if [ "$from_digest" != "$to_digest" ]; then
    docker pull --quiet "$from" > /dev/null
    docker tag "$from" "$to"
    docker push --quiet "$to" > /dev/null
  fi
}

# The JSON array is the last line (as in ci-nx.sh, a pnpm warning can come before it).
mapfile -t projects < <(pnpm -s nx show projects -t docker-push --json | tail -n 1 | jq -r '.[]')
echo "Image projects: ${projects[*]}"
rm -rf "$IMAGE_KEYS_DIR"
pnpm nx run-many -t image-key --projects="$(IFS=,; echo "${projects[*]}")"

declare -A keys
published=()

for project in "${projects[@]}"; do
  if [ ! -s "$IMAGE_KEYS_DIR/$project" ]; then
    echo "$project has a docker-push target but no image-key target; see docs/deployment/test-environment.md." >&2
    exit 1
  fi
  key="$(cat "$IMAGE_KEYS_DIR/$project")"
  keys[$project]="$key"
  image="$IMAGE_REGISTRY/$project"
  commit_ref="$image:$IMAGE_TAG"
  key_ref="$image:$KEY_TAG_PREFIX$key"

  commit_digest="$(scripts/image-digest.sh "$commit_ref")"
  if [ -n "$commit_digest" ]; then
    echo "::notice::$commit_ref already exists; not built again."
    published+=("$project")
    continue
  fi

  key_digest="$(scripts/image-digest.sh "$key_ref")"
  if [ "$changed_only" = true ] && [ -n "$key_digest" ]; then
    latest_digest="$(scripts/image-digest.sh "$image:$latest_tag")"
    if [ "$latest_digest" = "$key_digest" ]; then
      echo "::notice::$project is unchanged since $image:$latest_tag; no image for this commit."
      continue
    fi
  fi

  if [ -n "$key_digest" ]; then
    echo "::notice::$project: reusing $key_ref, built earlier from the same inputs."
    retag "$key_ref" "$commit_ref"
  else
    echo "$project: no image built from these inputs yet; building it."
    pnpm nx run "$project:docker-push"
  fi
  published+=("$project")
done

if [ -n "$latest_tag" ]; then
  for project in "${published[@]}"; do
    image="$IMAGE_REGISTRY/$project"
    retag "$image:$IMAGE_TAG" "$image:$KEY_TAG_PREFIX${keys[$project]}"
    retag "$image:$IMAGE_TAG" "$image:$latest_tag"
  done
fi
