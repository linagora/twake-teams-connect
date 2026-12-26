import { createRemoteJWKSet, customFetch, type RemoteJWKSet } from 'jose';

import { summarizeError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { TeamsAppOperation } from './port.js';

// Microsoft "rotates the possible set of keys on a periodic basis", and checking for new ones
// every 24 hours is "a reasonable frequency" (Access tokens in the Microsoft identity platform,
// updated 2026-12-05, read 2026-12-16). jose also reads the set again, at most every 30 seconds,
// when a token names a key it does not hold.
const SIGNING_KEYS_MAX_AGE_MS = 24 * 60 * 60 * 1_000;
const SIGNING_KEYS_TIMEOUT_MS = 5_000;

const OPERATION: TeamsAppOperation = 'fetchSigningKeys';

// The jwks_uri of the tokens of every organization's tenant, on Microsoft's authority: it gave the
// same keys as the one of a tenant, each with the template of its issuer in place of that tenant's
// (read 2026-12-26).
export const SIGNING_KEYS_PATH = '/organizations/discovery/v2.0/keys';

// The keys that prove Microsoft's tokens, read at its jwks_uri or at the simulator's. A read that
// fails is logged under its operation, as the Graph client logs Microsoft's calls; the token's check
// then fails as a request Microsoft did not answer.
export function makeSigningKeys(authorityUrl: string, logger: Logger): RemoteJWKSet {
	const url = new URL(SIGNING_KEYS_PATH, authorityUrl);
	return createRemoteJWKSet(url, {
		cacheMaxAge: SIGNING_KEYS_MAX_AGE_MS,
		timeoutDuration: SIGNING_KEYS_TIMEOUT_MS,
		[customFetch]: async (input, init) => {
			let response: Response;
			try {
				response = await fetch(input, init);
			} catch (error: unknown) {
				logger.warn(
					{ operation: OPERATION, error: summarizeError(error) },
					'microsoft did not answer'
				);
				throw error;
			}
			if (response.status !== 200) {
				const requestId = response.headers.get('request-id');
				logger.warn(
					{ operation: OPERATION, status: response.status, requestId },
					'microsoft refused a call'
				);
			}
			return response;
		}
	});
}
