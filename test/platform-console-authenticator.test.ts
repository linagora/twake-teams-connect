import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
	makeAuthenticator,
	MOST_REFUSED_TOKENS,
	type Authenticate
} from '../src/platform/console/authenticator.js';
import type { Identity } from '../src/platform/console/identity.js';
import type { Revocations } from '../src/platform/console/revocations.js';
import type { SsoClient } from '../src/platform/console/sso.js';

const REFUSED_FOR_MS = 30_000;

const PERSON: Identity = {
	subject: 'ada.admin@example.test',
	email: 'ada.admin@example.test',
	name: 'Ada Admin',
	sessionId: 'session-1',
	// Past every time the tests move to.
	expiresAt: new Date('2099-01-01T00:00:00.000Z')
};

interface Fakes {
	readonly authenticate: Authenticate;
	// The tokens the SSO was asked about, in order.
	readonly asked: string[];
	// The reads of the platform's database.
	readonly reads: { tokens: number; sessions: number };
	// What the SSO answers about each token, which a test sets.
	readonly answers: Map<string, Identity | Error | null>;
}

function makeFakes(): Fakes {
	const asked: string[] = [];
	const reads = { tokens: 0, sessions: 0 };
	const answers = new Map<string, Identity | Error | null>();
	const sso: SsoClient = {
		fetchIdentity: async (token) => {
			asked.push(token);
			const answer = answers.get(token) ?? null;
			if (answer instanceof Error) throw answer;
			return answer;
		},
		verifyLogoutToken: () => Promise.reject(new Error('Not asked for here'))
	};
	const revocations: Revocations = {
		revokeSession: () => Promise.resolve(),
		revokeToken: () => Promise.resolve(),
		isTokenRevoked: () => {
			reads.tokens += 1;
			return Promise.resolve(false);
		},
		isSessionRevoked: () => {
			reads.sessions += 1;
			return Promise.resolve(false);
		}
	};
	return { authenticate: makeAuthenticator({ sso, revocations }), asked, reads, answers };
}

const makeSignInToken = (): string => randomBytes(32).toString('base64url');

describe('the console authenticator', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-31T10:00:00.000Z'));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe('a bearer that cannot be an access token', () => {
		it.each([
			['nothing', ''],
			['a space', 'two words'],
			['a line break', 'one\nline'],
			['a quote', '"quoted"'],
			['a tag', '<script>'],
			['a percent sign', '%41'],
			['a separator', 'a;b'],
			['a comma', 'a,b'],
			['a letter with an accent', 'caf\u00e9'],
			['padding before the end', 'ab=cd'],
			['padding alone', '==='],
			['more than 8192 characters', 'a'.repeat(8_193)]
		])('is refused, asking neither the SSO nor the database: %s', async (_name, bearer) => {
			const { authenticate, asked, reads } = makeFakes();

			const identity = await authenticate(bearer);

			expect(identity).toBeNull();
			expect(asked).toEqual([]);
			expect(reads).toEqual({ tokens: 0, sessions: 0 });
		});
	});

	describe('a bearer that can be an access token', () => {
		it.each([
			['a hexadecimal string', randomBytes(32).toString('hex')],
			['256 bits in base64url', makeSignInToken()],
			['a JSON web token', 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhZGEifQ.c2lnbmF0dXJl'],
			['base64 with its padding', 'ab+/cd=='],
			['8192 characters', 'a'.repeat(8_192)]
		])('is asked about at the SSO: %s', async (_name, token) => {
			const { authenticate, asked, answers } = makeFakes();
			answers.set(token, PERSON);

			const identity = await authenticate(token);

			expect(identity).toEqual(PERSON);
			expect(asked).toEqual([token]);
		});
	});

	describe('a token that the SSO refused', () => {
		it('is not asked about again for 30 seconds, at the SSO or in the database', async () => {
			const { authenticate, asked, reads } = makeFakes();
			const token = makeSignInToken();

			expect(await authenticate(token)).toBeNull();
			vi.advanceTimersByTime(REFUSED_FOR_MS - 1);
			expect(await authenticate(token)).toBeNull();
			expect(await authenticate(token)).toBeNull();

			expect(asked).toEqual([token]);
			expect(reads.tokens).toBe(1);
		});

		it('is asked about again after that time, and the SSO may vouch for it then', async () => {
			const { authenticate, asked, answers } = makeFakes();
			const token = makeSignInToken();
			expect(await authenticate(token)).toBeNull();
			answers.set(token, PERSON);

			vi.advanceTimersByTime(REFUSED_FOR_MS);
			const identity = await authenticate(token);

			expect(identity).toEqual(PERSON);
			expect(asked).toEqual([token, token]);
		});

		it('is remembered alone: another token is asked about at once', async () => {
			const { authenticate, asked, answers } = makeFakes();
			const refused = makeSignInToken();
			const vouched = makeSignInToken();
			answers.set(vouched, PERSON);
			expect(await authenticate(refused)).toBeNull();

			const identity = await authenticate(vouched);

			expect(identity).toEqual(PERSON);
			expect(asked).toEqual([refused, vouched]);
		});

		it('holds no more than a bounded number of tokens, forgetting the oldest first', async () => {
			const { authenticate, asked } = makeFakes();
			const tokens = Array.from({ length: MOST_REFUSED_TOKENS + 1 }, makeSignInToken);
			for (const token of tokens) await authenticate(token);
			const askedBefore = asked.length;

			await authenticate(tokens.at(-1) ?? '');
			const askedAboutTheNewest = asked.length - askedBefore;
			await authenticate(tokens[0] ?? '');
			const askedAboutTheOldest = asked.length - askedBefore - askedAboutTheNewest;

			expect(askedAboutTheNewest).toBe(0);
			expect(askedAboutTheOldest).toBe(1);
		});
	});

	describe('an SSO that does not answer', () => {
		it('is no verdict on the token: the token is asked about again at once', async () => {
			const { authenticate, asked, answers } = makeFakes();
			const token = makeSignInToken();
			answers.set(token, new Error('The SSO is down'));

			await expect(authenticate(token)).rejects.toThrow('The SSO is down');
			answers.set(token, PERSON);
			const identity = await authenticate(token);

			expect(identity).toEqual(PERSON);
			expect(asked).toEqual([token, token]);
		});
	});
});
