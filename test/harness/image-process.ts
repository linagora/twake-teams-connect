import { spawn } from 'node:child_process';

import { watchProcess, type ServiceEnv, type ServiceProcess } from './service-process.js';

// A service of the repository as its image runs it, the way a deployment does: the image's own
// command, as the non-root user it names, on a read-only root filesystem, on the host's network so
// that it reaches the fakes and the database the harness started, and is reached as a service run
// from the sources is. The environment goes by name, never by value, so that no secret is on a
// command line. The files that the settings name, which the harness wrote on the host, are in the
// container at the same path, read-only, as a deployment's secret volume is. Linux only: Docker
// Desktop's host network is not the Mac's.
export function startImageProcess(
	image: string,
	command: readonly string[],
	env: ServiceEnv,
	files: readonly string[] = []
): ServiceProcess {
	const names = Object.keys(env).flatMap((name) => ['--env', name]);
	const mounts = files.flatMap((file) => ['--volume', `${file}:${file}:ro`]);
	const child = spawn(
		'docker',
		[
			'run',
			'--rm',
			'--network',
			'host',
			'--user',
			'10000:10000',
			'--read-only',
			'--label',
			'twake-teams-connect.test=true',
			...names,
			...mounts,
			image,
			...command
		],
		{ env: { PATH: process.env['PATH'] ?? '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] }
	);
	return watchProcess(child);
}

// What the image's platform runs, as its chart's Deployment names it.
export const PLATFORM_IMAGE_COMMAND = [
	'node',
	'--import',
	'./dist/platform/instrument.js',
	'dist/platform/main.js'
];
