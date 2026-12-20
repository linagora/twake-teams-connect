#!/usr/bin/env bash
# Stops the stack start.sh started, with its Postgres: the platform stops its bridges, and each fake
# its server, as SIGTERM asks.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
pid_file="$here/.stack/pid"

if [ -f "$pid_file" ]; then
	pid="$(cat "$pid_file")"
	if kill -0 "$pid" 2>/dev/null; then
		kill -TERM "$pid"
		for _ in $(seq 60); do
			kill -0 "$pid" 2>/dev/null || break
			sleep 1
		done
		kill -KILL "$pid" 2>/dev/null || true
	fi
	rm -f "$pid_file"
fi
