import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const execFileAsync = promisify(execFile);

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CHECK = `${ROOT}docker/check-native-library.sh`;
const DIGESTS = `${ROOT}docker/matrix-sdk-crypto.sha256`;
const PACKAGE = '@matrix-org/matrix-sdk-crypto-nodejs';
// The architectures that the image is built for: CI's runners, and a developer's Apple Silicon.
const BUILT_FOR = [
	'matrix-sdk-crypto.linux-x64-gnu.node',
	'matrix-sdk-crypto.linux-arm64-gnu.node'
];

function sha256(content: string): string {
	return createHash('sha256').update(content).digest('hex');
}

interface CheckResult {
	readonly exitCode: number;
	readonly stderr: string;
}

// The check as the Dockerfile runs it, on a folder where an install put native files.
async function runCheck(files: Record<string, string>, digests: string): Promise<CheckResult> {
	const work = await mkdtemp(join(tmpdir(), 'native-library-'));
	const folder = join(work, 'package');
	await mkdir(folder);
	for (const [name, content] of Object.entries(files)) await writeFile(join(folder, name), content);
	const digestFile = join(work, 'digests');
	await writeFile(digestFile, digests);
	try {
		await execFileAsync('bash', [CHECK, folder, digestFile]);
		return { exitCode: 0, stderr: '' };
	} catch (error) {
		const failure = z.object({ code: z.number(), stderr: z.string() }).parse(error);
		return { exitCode: failure.code, stderr: failure.stderr };
	}
}

const X64 = 'matrix-sdk-crypto.linux-x64-gnu.node';

describe("the native library that the image's install downloads", () => {
	it('passes the check when its digest is the one the repository lists', async () => {
		const result = await runCheck(
			{ [X64]: 'the release file' },
			`${sha256('the release file')}  ${X64}\n`
		);

		expect(result).toEqual({ exitCode: 0, stderr: '' });
	});

	it('stops the build when the file is not the one the repository lists', async () => {
		const result = await runCheck(
			{ [X64]: 'a replaced file' },
			`${sha256('the release file')}  ${X64}\n`
		);

		expect(result.exitCode).not.toBe(0);
		expect(result.stderr).toContain(`${X64} differs`);
	});

	it('stops the build on an architecture that the repository lists no digest for', async () => {
		const other = 'matrix-sdk-crypto.linux-riscv64-gnu.node';
		const result = await runCheck(
			{ [other]: 'the release file' },
			`# A comment\n${sha256('the release file')}  ${X64}\n`
		);

		expect(result.exitCode).not.toBe(0);
		expect(result.stderr).toContain(`${other}: `);
	});

	it('reads as no digest a line that is not 64 hexadecimal characters', async () => {
		const result = await runCheck(
			{ [X64]: 'the release file' },
			`${sha256('the release file').slice(1)}  ${X64}\n`
		);

		expect(result.exitCode).not.toBe(0);
		expect(result.stderr).toContain(`${X64}: `);
	});

	it('reads the last line of the digests when it ends with no newline', async () => {
		const result = await runCheck(
			{ [X64]: 'the release file' },
			`# A comment\n${sha256('the release file')}  ${X64}`
		);

		expect(result).toEqual({ exitCode: 0, stderr: '' });
	});

	it('stops the build when the install downloaded no file at all', async () => {
		const result = await runCheck(
			{ 'index.js': 'module.exports = {};' },
			`${sha256('x')}  ${X64}\n`
		);

		expect(result.exitCode).not.toBe(0);
		expect(result.stderr).toContain('downloaded none');
	});

	it('has a digest for each architecture the image is built for, of the version that the lock holds', async () => {
		const listed = await readFile(DIGESTS, 'utf8');
		const lock = z
			.object({
				packages: z.record(z.string(), z.object({ version: z.string().optional() }))
			})
			.parse(JSON.parse(await readFile(`${ROOT}package-lock.json`, 'utf8')));
		const locked = lock.packages[`node_modules/${PACKAGE}`]?.version;
		const named = new RegExp(`^# ${PACKAGE} (?<version>\\S+)$`, 'mu').exec(listed)?.groups?.[
			'version'
		];
		const digests = Object.fromEntries(
			[...listed.matchAll(/^(?<digest>[0-9a-f]{64}) {2}(?<name>\S+)$/gmu)].map((line) => [
				line.groups?.['name'],
				line.groups?.['digest']
			])
		);

		expect(
			named,
			`docker/matrix-sdk-crypto.sha256 is for ${named ?? 'no version'} and package-lock.json holds ${locked ?? 'none'}: renew the digests as the file's header says`
		).toBe(locked);
		expect(Object.keys(digests).sort()).toEqual([...BUILT_FOR].sort());
	});

	it('is checked by the Dockerfile as soon as npm ci has downloaded it', async () => {
		const dockerfile = await readFile(`${ROOT}Dockerfile`, 'utf8');
		const stage = (
			/^FROM \S+ AS build$(?<body>[\s\S]*?)(?=^FROM )/mu.exec(dockerfile)?.groups?.['body'] ?? ''
		).replaceAll(/\s*\\\n\s*/gu, ' ');
		const install = stage.indexOf('RUN npm ci');
		const check = stage.indexOf(`check-native-library.sh node_modules/${PACKAGE} `);
		const compile = stage.indexOf('RUN npm run build');

		expect(install).toBeGreaterThanOrEqual(0);
		expect(check).toBeGreaterThan(install);
		expect(compile).toBeGreaterThan(check);
	});
});
