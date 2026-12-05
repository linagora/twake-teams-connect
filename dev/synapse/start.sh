#!/bin/sh
# Synapse refuses to start without a signing key; the disposable homeserver makes the missing ones
# before it runs.
set -e
python -m synapse.app.homeserver --config-path /config/homeserver.yaml --generate-keys
exec python -m synapse.app.homeserver --config-path /config/homeserver.yaml
