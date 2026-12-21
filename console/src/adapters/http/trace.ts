import { asRecord } from '@/adapters/http/json';
import type { TraceAuthor, TracePage, TraceQuery, TraceRecord, TraceTarget } from '@/domain/trace';

// What the platform's `GET /console/api/trace` answers (src/platform/console/trace-routes.ts), read
// for what the console shows of it: a body that is not a page of the trace is no answer the console
// can act on, and gives null.

function readAuthor(value: unknown): TraceAuthor | null {
	const body = asRecord(value);
	if (body === null) return null;
	if (body['kind'] === 'command-line') return { kind: 'command-line' };
	const { subject, email } = body;
	if (
		body['kind'] !== 'person' ||
		(subject !== null && typeof subject !== 'string') ||
		typeof email !== 'string'
	) {
		return null;
	}
	return { kind: 'person', subject, email };
}

function readTarget(value: unknown): TraceTarget | null {
	const body = asRecord(value);
	if (body === null) return null;
	const { kind, id, change } = body;
	if (
		typeof kind !== 'string' ||
		typeof id !== 'string' ||
		(change !== null && typeof change !== 'string')
	) {
		return null;
	}
	return { kind, id, change };
}

function readTargets(value: unknown): readonly TraceTarget[] | null {
	if (!Array.isArray(value)) return null;
	const targets = value.map(readTarget);
	return targets.every((target) => target !== null) ? targets : null;
}

function readRecord(value: unknown): TraceRecord | null {
	const body = asRecord(value);
	if (body === null) return null;
	const { id, at, organizationId, action, outcome, step, reason } = body;
	const author = readAuthor(body['author']);
	const targets = readTargets(body['targets']);
	if (
		typeof id !== 'number' ||
		typeof at !== 'string' ||
		Number.isNaN(Date.parse(at)) ||
		author === null ||
		(organizationId !== null && typeof organizationId !== 'string') ||
		typeof action !== 'string' ||
		targets === null ||
		typeof outcome !== 'string' ||
		(step !== null && typeof step !== 'string') ||
		(reason !== null && typeof reason !== 'string')
	) {
		return null;
	}
	return { id, at, author, organizationId, action, targets, outcome, step, reason };
}

export function readTracePage(body: unknown): TracePage | null {
	const page = asRecord(body);
	const list = page?.['records'];
	const next = page?.['next'];
	if (!Array.isArray(list) || (next !== null && typeof next !== 'number')) return null;
	const records = list.map(readRecord);
	return records.every((record) => record !== null) ? { records, next } : null;
}

// The query string of a page: the parameters the platform takes, and no other.
export function makeTraceSearchParams(query: TraceQuery): URLSearchParams {
	const params = new URLSearchParams({ limit: String(query.limit) });
	if (query.organizationId !== null) params.set('organization', query.organizationId);
	if (query.before !== null) params.set('before', String(query.before));
	return params;
}
