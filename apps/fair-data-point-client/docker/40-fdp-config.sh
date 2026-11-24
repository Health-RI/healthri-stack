#!/bin/sh
# Runs when the container starts (the nginx image runs every script in /docker-entrypoint.d/) and
# writes config.js, the settings the app reads when the page loads, from environment variables.
# Every variable is required: a missing one stops the container instead of serving a client
# that talks to the wrong API or the wrong Keycloak.
set -eu

# The values end up inside a JavaScript string, so only characters a URL or a name needs are
# allowed: no quotes, backslashes, spaces or angle brackets.
require() {
  eval "value=\${$1:-}"
  if [ -z "$value" ]; then
    echo "$1 must be set" >&2
    exit 1
  fi
  case "$value" in
    *[!A-Za-z0-9:/._~%@+=-]*)
      echo "$1 contains a character that is not allowed here" >&2
      exit 1
      ;;
  esac
}

# No trailing slash: the app appends paths such as /api/resources to it.
require_base_url() {
  require "$1"
  case "$value" in
    http://* | https://*) ;;
    *)
      echo "$1 must start with http:// or https://" >&2
      exit 1
      ;;
  esac
  case "$value" in
    */)
      echo "$1 must not end with a slash" >&2
      exit 1
      ;;
  esac
}

require_base_url FDP_API_BASE_URL
require_base_url KEYCLOAK_URL
require KEYCLOAK_REALM
require KEYCLOAK_CLIENT_ID

cat > /usr/share/nginx/html/config.js <<CONFIG
window.__FDP_CONFIG__ = {
  apiBaseUrl: '${FDP_API_BASE_URL}',
  keycloak: { url: '${KEYCLOAK_URL}', realm: '${KEYCLOAK_REALM}', clientId: '${KEYCLOAK_CLIENT_ID}' },
};
CONFIG
echo "wrote config.js for API ${FDP_API_BASE_URL} and Keycloak ${KEYCLOAK_URL}"
