import type { BridgeCreation, BridgeIssue } from '@/application/ports/console-api';
import type { Bridge, BridgeValues, Deployment, Organization } from '@/domain/organization';

// What the platform's `GET /console/api/organizations` and `POST .../organizations/{id}/bridge`
// answer (src/platform/console/organizations-routes.ts), read for what the console shows of it: a
// body that is not one of them is no answer the console can act on, and gives null.

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? Object.fromEntries(Object.entries(value))
		: null;
}

function readBridge(value: unknown): Bridge | null {
	const body = asRecord(value);
	if (body === null) return null;
	const { id, serverName, homeserverUrl, twakeChatUrl, state, failedStep, exitsInRow, links } =
		body;
	if (
		typeof id !== 'string' ||
		typeof serverName !== 'string' ||
		typeof homeserverUrl !== 'string' ||
		typeof twakeChatUrl !== 'string' ||
		typeof state !== 'string' ||
		(failedStep !== null && typeof failedStep !== 'string') ||
		typeof exitsInRow !== 'number' ||
		(links !== null && typeof links !== 'number')
	) {
		return null;
	}
	return { id, serverName, homeserverUrl, twakeChatUrl, state, failedStep, exitsInRow, links };
}

function readDeployment(value: unknown): Deployment | null {
	const body = asRecord(value);
	if (body === null) return null;
	const { status, step, suspended } = body;
	if (
		(status !== null && typeof status !== 'string') ||
		(step !== null && typeof step !== 'string') ||
		typeof suspended !== 'boolean'
	) {
		return null;
	}
	return { status, step, suspended };
}

function readValues(value: unknown): BridgeValues | null {
	const body = asRecord(value);
	if (body === null) return null;
	const { serverName, homeserverUrl, twakeChatUrl } = body;
	if (
		typeof serverName !== 'string' ||
		typeof homeserverUrl !== 'string' ||
		typeof twakeChatUrl !== 'string'
	) {
		return null;
	}
	return { serverName, homeserverUrl, twakeChatUrl };
}

function readOrganization(value: unknown): Organization | null {
	const body = asRecord(value);
	if (body === null) return null;
	const { id, domain } = body;
	if (typeof id !== 'string' || (domain !== null && typeof domain !== 'string')) return null;
	const deployment = body['deployment'] === null ? null : readDeployment(body['deployment']);
	const bridge = body['bridge'] === null ? null : readBridge(body['bridge']);
	const proposal = body['proposal'] === null ? null : readValues(body['proposal']);
	if (
		(body['deployment'] !== null && deployment === null) ||
		(body['bridge'] !== null && bridge === null) ||
		(body['proposal'] !== null && proposal === null)
	) {
		return null;
	}
	return { id, domain, deployment, bridge, proposal };
}

export function readOrganizations(body: unknown): readonly Organization[] | null {
	const list = asRecord(body)?.['organizations'];
	if (!Array.isArray(list)) return null;
	const organizations = list.map(readOrganization);
	return organizations.every((organization) => organization !== null) ? organizations : null;
}

function readIssues(value: unknown): readonly BridgeIssue[] | null {
	if (!Array.isArray(value)) return null;
	const issues = value.map((item): BridgeIssue | null => {
		const issue = asRecord(item);
		return typeof issue?.['path'] === 'string' && typeof issue['message'] === 'string'
			? { path: issue['path'], message: issue['message'] }
			: null;
	});
	return issues.every((issue) => issue !== null) ? issues : null;
}

// How the platform ended a creation, by the status and the body it answered with, or null when it
// answered otherwise: a refusal of the person's token, an unexpected failure.
export function readBridgeCreation(status: number, body: unknown): BridgeCreation | null {
	const answer = asRecord(body);
	if (answer === null) return null;
	if (status === 201) {
		const bridge = readBridge(answer['bridge']);
		return bridge === null ? null : { kind: 'created', bridge };
	}
	if (status === 409 && answer['error'] === 'exists') {
		const bridge = readBridge(answer['bridge']);
		return bridge === null ? null : { kind: 'exists', bridge };
	}
	if (status === 400 && answer['error'] === 'invalid') {
		const issues = readIssues(answer['issues']);
		return issues === null ? null : { kind: 'invalid', issues };
	}
	if (status === 404 && answer['error'] === 'not found') return { kind: 'not found' };
	if (status === 502 && answer['error'] === 'failed') {
		const { step, reason } = answer;
		const bridge = answer['bridge'] === undefined ? null : readBridge(answer['bridge']);
		if (typeof step !== 'string' || typeof reason !== 'string') return null;
		if (answer['bridge'] !== undefined && bridge === null) return null;
		return { kind: 'failed', step, reason, bridge };
	}
	return null;
}
