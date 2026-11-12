#!/usr/bin/env sh
# Thin wrapper around the Node implementation (no jq/curl dependency, works on
# Windows and Linux). Ensures the 587 listener and the delivery WebHook exist,
# restarting Stalwart only when something changed.
set -eu
exec node "$(dirname "$0")/stalwart-configure.mjs" "$@"
