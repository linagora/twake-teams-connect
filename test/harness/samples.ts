import { readdir, readFile } from 'node:fs/promises';
import { expect } from 'vitest';

// The sample of each answer that Twake Pro and the Twake dashboard read or change, in the docs: what
// a screen's own tests take as the platform's answer, and what the platform's suite holds its
// answers to.
const SAMPLES = new URL('../../docs/applications-api-samples/', import.meta.url);

export interface Sample {
	readonly status: number;
	readonly body: unknown;
}

export async function readSample(name: string): Promise<Sample> {
	return JSON.parse(await readFile(new URL(`${name}.json`, SAMPLES), 'utf8')) as Sample;
}

// The name of every sample the docs hold, in order.
export async function listSamples(): Promise<string[]> {
	return (await readdir(SAMPLES))
		.filter((file) => file.endsWith('.json'))
		.map((file) => file.slice(0, -'.json'.length))
		.toSorted();
}

// The suite that holds the real answer to each sample, and fails unless it compared every one of its
// own. A suite of its own names its samples here; the reads' suite holds all the others, so that a
// sample that no suite names fails the reads' suite until a suite takes it.
export type SampleSuite = 'reads' | 'changes' | 'deletion';

const CHANGES_SAMPLES: readonly string[] = [
	'dashboard-bridge-created',
	'dashboard-bridge-creation-started',
	'refusal-agreement-exists',
	'refusal-agreement-other-version',
	'refusal-agreement-required',
	'refusal-allowlist-failed',
	'refusal-allowlist-invalid',
	'refusal-allowlist-not-listed',
	'refusal-allowlist-not-running',
	'refusal-bridge-exists',
	'refusal-bridge-invalid',
	'refusal-bridge-language-invalid',
	'refusal-bridge-not-made',
	'refusal-bridge-stopped',
	'refusal-connection-people-invalid',
	'refusal-connection-people-not-listed',
	'refusal-connection-spent',
	'refusal-home-tenant-exists',
	'refusal-not-running',
	'refusal-tenant-by-hand',
	'refusal-tenant-failed',
	'refusal-tenant-invalid',
	'refusal-tenant-name-taken',
	'refusal-tenant-not-found',
	'twake-pro-agreement-accepted',
	'twake-pro-agreement-none',
	'twake-pro-agreement-on-paper',
	'twake-pro-agreement-to-accept',
	'twake-pro-allowlist-changed',
	'twake-pro-allowlist-unchanged',
	'twake-pro-connection-asked',
	'twake-pro-connection-asked-with-people',
	'twake-pro-connection-revoked',
	'twake-pro-tenant-corrected',
	'twake-pro-tenant-disconnected-home',
	'twake-pro-tenant-disconnected-partner',
	'twake-pro-update-asked',
	'twake-pro-update-revoked'
];

// The deletion of a bridge runs a platform of its own, with the bridges it deletes, and holds its two
// samples there.
const DELETION_SAMPLES: readonly string[] = [
	'dashboard-bridge-deletion-started',
	'dashboard-organization-deletion-stopped'
];

function isOwnedBy(suite: SampleSuite, name: string): boolean {
	if (CHANGES_SAMPLES.includes(name)) return suite === 'changes';
	if (DELETION_SAMPLES.includes(name)) return suite === 'deletion';
	return suite === 'reads';
}

// The name of every sample the docs hold that the suite holds the real answer to, in order.
export async function listSamplesOf(suite: SampleSuite): Promise<string[]> {
	return (await listSamples()).filter((name) => isOwnedBy(suite, name));
}

// What changes in a real answer from one run to the next, which a sample holds as a constant.
export interface AnswerMasks {
	// What the run made, by the constant in its place: the bridges' and connections' ids, the
	// address of a fake of the suite.
	readonly values?: ReadonlyMap<string, string>;
	// The instants that the platform makes when it is asked, by the field that holds each: a
	// connection's `createdAt` is the time it was asked for.
	readonly instants?: Readonly<Record<string, string>>;
}

function mask(value: unknown, field: string | null, masks: AnswerMasks): unknown {
	if (typeof value === 'string') {
		const constant = masks.values?.get(value);
		if (constant !== undefined) return constant;
		const instant = field === null ? undefined : masks.instants?.[field];
		return instant !== undefined && !Number.isNaN(Date.parse(value)) ? instant : value;
	}
	if (Array.isArray(value)) return value.map((each) => mask(each, field, masks));
	if (typeof value === 'object' && value !== null) {
		return Object.fromEntries(
			Object.entries(value).map(([name, each]) => [name, mask(each, name, masks)])
		);
	}
	return value;
}

const compared = new Set<string>();

// Fails unless the answer is the sample's, once what changes between runs is replaced by the
// sample's constants.
export async function expectSample(
	name: string,
	answer: { readonly status: number; readonly body: unknown },
	masks: AnswerMasks = {}
): Promise<void> {
	compared.add(name);
	expect({ status: answer.status, body: mask(answer.body, null, masks) }, name).toEqual(
		await readSample(name)
	);
}

// The samples of the suite that `expectSample` compared so far, in order.
export function listComparedSamplesOf(suite: SampleSuite): string[] {
	return [...compared].filter((name) => isOwnedBy(suite, name)).toSorted();
}
