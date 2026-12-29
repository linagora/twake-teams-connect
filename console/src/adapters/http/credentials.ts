import { asRecord } from '@/adapters/http/json';
import { CREDENTIAL_NAMES, CREDENTIAL_STATES, type Credential } from '@/domain/credentials';

// What the platform's `GET /console/api/credentials` answers
// (src/platform/console/credentials-routes.ts): a body that is not one is no answer the console can
// act on, and gives null.

function readCredential(value: unknown): Credential | null {
	const body = asRecord(value);
	const name = CREDENTIAL_NAMES.find((known) => known === body?.['credential']);
	const state = CREDENTIAL_STATES.find((known) => known === body?.['state']);
	const endsAt = body?.['endsAt'];
	if (name === undefined || state === undefined) return null;
	if (typeof endsAt !== 'string' || Number.isNaN(Date.parse(endsAt))) return null;
	return { name, endsAt, state };
}

export function readCredentials(value: unknown): readonly Credential[] | null {
	const list = asRecord(value)?.['credentials'];
	if (!Array.isArray(list)) return null;
	const credentials = list.map(readCredential);
	return credentials.every((credential) => credential !== null) ? credentials : null;
}
