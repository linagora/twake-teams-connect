import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const execFileAsync = promisify(execFile);

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LIST = `${ROOT}.github/list-components.sh`;

const listSchema = z.looseObject({
	components: z.array(z.looseObject({ name: z.string(), purl: z.string().optional() }))
});
type ComponentList = z.infer<typeof listSchema>;

// What Grype writes of an image: its packages, and the advisories it knows for them that day.
const SCANNED = {
	bomFormat: 'CycloneDX',
	specVersion: '1.6',
	serialNumber: 'urn:uuid:3e671687-395b-41f5-a30f-a58921a69b79',
	metadata: { component: { type: 'container', name: 'the-image' } },
	components: [
		{ 'bom-ref': 'libc6', type: 'library', name: 'libc6', purl: 'pkg:deb/debian/libc6@2.41' },
		{ 'bom-ref': 'postgres', type: 'library', name: 'postgres', purl: 'pkg:npm/postgres@4.2.0' }
	],
	vulnerabilities: [{ id: 'CVE-2026-0001' }]
};

interface Listing {
	readonly exitCode: number;
	readonly stderr: string;
	readonly file: string;
}

async function runList(scanned: unknown): Promise<Listing> {
	const work = await mkdtemp(join(tmpdir(), 'image-components-'));
	const file = join(work, 'components', 'components.cdx.json');
	await writeFile(join(work, 'scanned.json'), JSON.stringify(scanned));
	try {
		await execFileAsync('bash', [LIST, join(work, 'scanned.json'), file]);
		return { exitCode: 0, stderr: '', file };
	} catch (error) {
		const failure = z.object({ code: z.number(), stderr: z.string() }).parse(error);
		return { exitCode: failure.code, stderr: failure.stderr, file };
	}
}

async function readList(listing: Listing): Promise<ComponentList> {
	return listSchema.parse(JSON.parse(await readFile(listing.file, 'utf8')));
}

async function readConsoleDependencies(
	kind: 'dependencies' | 'devDependencies'
): Promise<string[]> {
	const names = z.record(z.string(), z.string());
	const manifest = z
		.object({ dependencies: names, devDependencies: names })
		.parse(JSON.parse(await readFile(`${ROOT}console/package.json`, 'utf8')));
	return Object.keys(manifest[kind]);
}

describe('the list of what the image holds', () => {
	it("names what the scanner read in the image, and the libraries of the console's pages", async () => {
		const listing = await runList(SCANNED);
		const list = await readList(listing);
		const names = list.components.map((component) => component.name);

		expect(listing.exitCode).toBe(0);
		expect(names).toEqual(expect.arrayContaining(['libc6', 'postgres']));
		expect(names).toEqual(expect.arrayContaining(await readConsoleDependencies('dependencies')));
		for (const name of await readConsoleDependencies('devDependencies')) {
			expect(names).not.toContain(name);
		}
	});

	it('keeps what says which image it is of, and leaves out the advisories known that day', async () => {
		const list = await readList(await runList(SCANNED));

		expect(list).toMatchObject({
			bomFormat: 'CycloneDX',
			serialNumber: SCANNED.serialNumber,
			metadata: SCANNED.metadata
		});
		expect(list).not.toHaveProperty('vulnerabilities');
	});

	it('is refused when the scanner read nothing in the image', async () => {
		const listing = await runList({ ...SCANNED, components: [] });

		expect(listing.exitCode).not.toBe(0);
		expect(listing.stderr).toContain('names no component');
	});

	it('is refused past the size that GitHub signs', async () => {
		const large = { ...SCANNED.components[0], description: 'x'.repeat(16 * 1024 * 1024) };
		const listing = await runList({ ...SCANNED, components: [large] });

		expect(listing.exitCode).not.toBe(0);
		expect(listing.stderr).toContain('16 MiB');
	});
});
