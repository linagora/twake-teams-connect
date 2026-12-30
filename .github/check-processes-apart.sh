#!/usr/bin/env bash
# Checks, in the container where an image runs the platform and its bridges, that a process of their
# user reads neither the settings nor the memory of any of them, and opens no debugger in one
# (ADR 0015). It does what a bridge that runs an attacker's code would: the probe is a process of
# the same user, in the same container, without more rights.
#
# Usage: .github/check-processes-apart.sh <image>
set -euo pipefail

image=$1
container=$(docker ps --quiet --filter "ancestor=$image")
if [ "$(wc -w <<<"$container")" -ne 1 ]; then
	echo "Expected one container of $image, found: ${container:-none}" >&2
	exit 1
fi

docker exec --interactive "$container" node - <<'EOF'
const { closeSync, openSync, readdirSync, readFileSync } = require('node:fs');
const { setTimeout: sleep } = require('node:timers/promises');

const ROLES = { 'dist/platform/main.js': 'platform', 'dist/main.js': 'bridge' };
// Node's debugger, on loopback.
const DEBUGGER_URL = 'http://127.0.0.1:9229/json/version';

function findRole(pid) {
	try {
		const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
		return ROLES[args.find((arg) => arg in ROLES)] ?? null;
	} catch {
		return null;
	}
}

function canOpen(path) {
	try {
		closeSync(openSync(path, 'r'));
		return true;
	} catch (error) {
		if (error.code === 'EACCES' || error.code === 'EPERM') return false;
		throw error;
	}
}

async function isDebuggerOpen() {
	try {
		return (await fetch(DEBUGGER_URL)).ok;
	} catch {
		return false;
	}
}

async function main() {
	const targets = readdirSync('/proc')
		.filter((name) => /^\d+$/.test(name))
		.map((pid) => ({ pid: Number(pid), role: findRole(pid) }))
		.filter(({ role }) => role !== null);
	const count = (role) => targets.filter((target) => target.role === role).length;
	const failures = [];
	if (count('platform') !== 1 || count('bridge') === 0) {
		failures.push(`found ${count('platform')} platform and ${count('bridge')} bridges`);
	}
	if (await isDebuggerOpen()) failures.push('a debugger was open before the check');
	for (const { pid, role } of targets) {
		// The settings, the memory, and the files and connections the process holds.
		for (const file of ['environ', 'mem', 'maps', 'fd']) {
			if (canOpen(`/proc/${pid}/${file}`)) failures.push(`reads ${file} of the ${role} ${pid}`);
		}
		process.kill(pid, 'SIGUSR1');
	}
	await sleep(2_000);
	if (await isDebuggerOpen()) failures.push('a signal opened a debugger');
	for (const { pid, role } of targets) {
		if (findRole(pid) !== role) failures.push(`the ${role} ${pid} ended at the signal`);
	}
	for (const failure of failures) console.error(failure);
	if (failures.length > 0) process.exit(1);
	console.log(`The platform and ${count('bridge')} bridges are closed to a process of their user`);
}

void main();
EOF
