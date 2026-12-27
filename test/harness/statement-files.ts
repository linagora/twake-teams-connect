import { readdir, readFile } from 'node:fs/promises';
import { expect } from 'vitest';

import type { ApplicationCallOptions } from './applications.js';
import type { RunningPlatform } from './platform.js';
import { callService } from './service-process.js';

// What a call to the platform's internal listener answers with a file: its bytes, which a text read
// of the answer would strip the byte order mark from.
export interface ApplicationFile {
	readonly status: number;
	readonly headers: Headers;
	readonly bytes: Buffer;
}

export async function callApplicationFile(
	platform: Pick<RunningPlatform, 'internalUrl'>,
	path: string,
	options: ApplicationCallOptions = {}
): Promise<ApplicationFile> {
	const headers: Record<string, string> = {};
	if (options.token !== undefined) headers['authorization'] = `Bearer ${options.token}`;
	if (options.actor !== undefined) headers['x-actor'] = options.actor;
	const answer = await callService(`${platform.internalUrl}${path}`, {
		method: options.method ?? 'GET',
		headers
	});
	return {
		status: answer.status,
		headers: answer.headers,
		bytes: Buffer.from(await answer.arrayBuffer())
	};
}

// The file as text, its byte order mark kept as the character it is.
export function readFileText(file: ApplicationFile): string {
	return new TextDecoder('utf-8', { ignoreBOM: true }).decode(file.bytes);
}

// The file samples of the docs, next to the JSON ones: what a screen's own tests take as the
// platform's file.
const SAMPLES = new URL('../../docs/applications-api-samples/', import.meta.url);

export async function listFileSamples(): Promise<string[]> {
	return (await readdir(SAMPLES))
		.filter((file) => file.endsWith('.csv'))
		.map((file) => file.slice(0, -'.csv'.length))
		.toSorted();
}

const compared = new Set<string>();

// Fails unless the file's text is the sample's, once the months of the run, which change with the
// day it runs, are replaced by the sample's.
export async function expectFileSample(
	name: string,
	text: string,
	months: ReadonlyMap<string, string>
): Promise<void> {
	compared.add(name);
	const masked = text.replace(/\d{4}-\d{2}/g, (month) => months.get(month) ?? month);
	expect(masked, name).toEqual(await readFile(new URL(`${name}.csv`, SAMPLES), 'utf8'));
}

export function listComparedFileSamples(): string[] {
	return [...compared].toSorted();
}
