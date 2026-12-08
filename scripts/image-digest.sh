#!/usr/bin/env bash
# Prints the digest of an image in a registry, or nothing when the registry says it doesn't exist.
# Any other failure (authentication, a rate limit, a registry or network error) fails the script,
# so a caller never mistakes an outage for a missing image: publish-images.sh would rebuild and
# overwrite an image that exists, and deploy-test.yml would silently skip a deploy.
#
# Usage: scripts/image-digest.sh <image reference>     e.g. ghcr.io/health-ri/portal-server:<sha>
# Needs `docker buildx` and, for a private registry, a prior `docker login`.
set -euo pipefail

ref="${1:?usage: image-digest.sh <image reference>}"

if output="$(docker buildx imagetools inspect "$ref" --format '{{json .Manifest}}' 2>&1)"; then
  jq -r '.digest' <<< "$output"
# The registry answered 404 for this reference: buildx reports exactly `<ref>: not found`.
elif [[ "$output" == *"$ref: not found"* ]]; then
  exit 0
else
  echo "Could not look up $ref in the registry: $output" >&2
  exit 1
fi
