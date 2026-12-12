#!/bin/sh
# Synapse refuses to start without a signing key; the disposable homeserver makes the missing ones
# before it runs. A test stack may put settings of its own in /registration/homeserver.yaml, which
# Synapse reads after this directory's and which win over them.
set -e
set -- --config-path /config/homeserver.yaml
if [ -f /registration/homeserver.yaml ]; then
	set -- "$@" --config-path /registration/homeserver.yaml
fi
python -m synapse.app.homeserver "$@" --generate-keys
exec python -m synapse.app.homeserver "$@"
