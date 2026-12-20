#!/usr/bin/env bash
# Starts the stack the journeys run against, in the background: Postgres in Docker, the fakes of what
# the platform meets, and the platform (test/e2e-stack/main.ts), either as the image E2E_APP_IMAGE
# names runs it, which carries the console it serves, or from the repository's sources, serving the
# console built in console/dist: build it first, npm run build in console/. It returns once the
# console answers, and fails with the stack's log when the stack stops first.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
root="$(cd "$here/../.." && pwd)"
state="$here/.stack/stack.json"

mkdir -p "$here/.stack"
rm -f "$state"
if [ -z "${E2E_APP_IMAGE:-}" ] && [ ! -f "$root/console/dist/index.html" ]; then
	echo "The console is not built: run npm run build in console/" >&2
	exit 1
fi
(cd "$root" && exec node --import tsx test/e2e-stack/main.ts) >"$here/.stack/stack.log" 2>&1 &
echo $! >"$here/.stack/pid"

for _ in $(seq 180); do
	if [ -f "$state" ]; then
		url="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).consoleUrl)' "$state")"
		if curl -fsS -o /dev/null "$url" && curl -fsS -o /dev/null "${url}env.js"; then
			echo "The stack is ready: $url"
			exit 0
		fi
	fi
	if ! kill -0 "$(cat "$here/.stack/pid")" 2>/dev/null; then
		echo "The stack stopped:" >&2
		cat "$here/.stack/stack.log" >&2
		exit 1
	fi
	sleep 1
done
echo "The stack was not ready in three minutes:" >&2
cat "$here/.stack/stack.log" >&2
exit 1
