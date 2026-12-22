import { z } from 'zod';

import { httpUrl, isSecureOrLocal } from '../../config.js';
import { findLanguage, type Language } from '../../i18n/languages.js';
import { summarizeError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';

// What asking for a person's language comes to (#352): the server answered, and the person chose
// one of the seven, or none of them, as when it keeps no language for them or one of another
// language; or it did not answer, which tells nothing of the person. A server that failed is left
// alone for a while. One that has no profile for the person is not, since its other answers stand.
export type LanguageAnswer =
	| { readonly kind: 'answered'; readonly language: Language | null }
	| { readonly kind: 'unanswered'; readonly serverFailed: boolean };

// Where each person's language is kept.
export interface LanguageSource {
	fetchAnswer(matrixUserId: string): Promise<LanguageAnswer>;
	// Ends the session the source holds at the homeserver.
	close(): Promise<void>;
}

export interface TwakeChatSourceDeps {
	// The homeserver the bridge reaches: its well-known names the Twake Chat server, and the bridge
	// bot signs in there.
	readonly homeserverUrl: string;
	// The application service's token, which the homeserver alone gets, and the bot's localpart.
	readonly asToken: string;
	readonly botLocalpart: string;
	readonly logger: Logger;
}

// A whole lookup, from the server's address to its answer, past which the bridge goes on without.
const LOOKUP_TIMEOUT_MS = 2_000;
const SIGN_OUT_TIMEOUT_MS = 2_000;
// How long the server's address is kept before the homeserver's well-known is read again.
const SERVER_URL_KEPT_MS = 60 * 60 * 1_000;
// The bridge bot signs in under one device, so that its sessions do not pile up at the homeserver.
const DEVICE_ID = 'twake-teams-connect';
const SERVER_FAILED: LanguageAnswer = { kind: 'unanswered', serverFailed: true };
const NO_PROFILE: LanguageAnswer = { kind: 'unanswered', serverFailed: false };

const wellKnownSchema = z.object({
	't.server': z.object({ base_url: httpUrl }).optional()
});
const loginSchema = z.object({ access_token: z.string().min(1) });
const userInfoSchema = z.object({ language: z.unknown().optional() });

interface HttpAnswer {
	readonly status: number;
	// The body as JSON, or null when it is none.
	readonly body: unknown;
}

// The organization's Twake Chat server, which keeps the language each person chose in the Settings
// app and answers it at `/_twake/v1/user_info/{userId}` to any account of the homeserver. The
// homeserver's well-known names it, so that no address is set. The bridge bot signs in at the
// homeserver as its application service, with a session of its own, which it shows the server in
// place of the application service's token: that server keeps the tokens it receives.
export function makeTwakeChatSource(deps: TwakeChatSourceDeps): LanguageSource {
	const { homeserverUrl, asToken, botLocalpart, logger } = deps;
	let server: { readonly url: string; readonly readAt: number } | null = null;
	let sessionToken: string | null = null;

	const findServerUrl = async (signal: AbortSignal): Promise<string | null> => {
		if (server !== null && Date.now() - server.readAt < SERVER_URL_KEPT_MS) return server.url;
		const read = await fetchJson(
			`${withoutSlash(homeserverUrl)}/.well-known/matrix/client`,
			{},
			signal
		);
		const parsed = read.status === 200 ? wellKnownSchema.safeParse(read.body) : null;
		const url = parsed?.success ? (parsed.data['t.server']?.base_url ?? null) : null;
		if (url === null) {
			logger.warn(
				{ step: 'well-known', status: read.status },
				'the Twake Chat server was not found'
			);
			return null;
		}
		// The bot's session goes to this address: not in the clear, outside the machine itself.
		if (!isSecureOrLocal(new URL(url))) {
			logger.warn({ step: 'well-known' }, 'the Twake Chat server is neither on HTTPS nor local');
			return null;
		}
		server = { url, readAt: Date.now() };
		return url;
	};

	const fetchSessionToken = async (signal: AbortSignal): Promise<string | null> => {
		const answer = await fetchJson(
			`${withoutSlash(homeserverUrl)}/_matrix/client/v3/login`,
			{
				method: 'POST',
				headers: { authorization: `Bearer ${asToken}`, 'content-type': 'application/json' },
				body: JSON.stringify({
					type: 'm.login.application_service',
					identifier: { type: 'm.id.user', user: botLocalpart },
					device_id: DEVICE_ID
				})
			},
			signal
		);
		const parsed = answer.status === 200 ? loginSchema.safeParse(answer.body) : null;
		if (!parsed?.success) {
			logger.warn({ step: 'sign-in', status: answer.status }, 'the bridge bot could not sign in');
			return null;
		}
		sessionToken = parsed.data.access_token;
		return sessionToken;
	};

	const fetchUserInfo = (
		serverUrl: string,
		matrixUserId: string,
		token: string,
		signal: AbortSignal
	): Promise<HttpAnswer> =>
		fetchJson(
			`${withoutSlash(serverUrl)}/_twake/v1/user_info/${encodeURIComponent(matrixUserId)}`,
			{ headers: { authorization: `Bearer ${token}`, accept: 'application/json' } },
			signal
		);

	const fetchLanguageAnswer = async (
		matrixUserId: string,
		signal: AbortSignal
	): Promise<LanguageAnswer> => {
		const serverUrl = await findServerUrl(signal);
		if (serverUrl === null) return SERVER_FAILED;
		const token = sessionToken ?? (await fetchSessionToken(signal));
		if (token === null) return SERVER_FAILED;
		let answer = await fetchUserInfo(serverUrl, matrixUserId, token, signal);
		if (answer.status === 401) {
			// The homeserver ended the session, as when it signs a device out: the bot signs in again, once.
			sessionToken = null;
			const renewed = await fetchSessionToken(signal);
			if (renewed === null) return SERVER_FAILED;
			answer = await fetchUserInfo(serverUrl, matrixUserId, renewed, signal);
		}
		if (answer.status === 404) {
			logger.info(
				{ step: 'user-info', status: 404 },
				'the Twake Chat server has no profile for a person'
			);
			return NO_PROFILE;
		}
		const info = answer.status === 200 ? userInfoSchema.safeParse(answer.body) : null;
		if (!info?.success) {
			logger.warn(
				{ step: 'user-info', status: answer.status },
				'the language of a person was not read'
			);
			return SERVER_FAILED;
		}
		const { language } = info.data;
		return {
			kind: 'answered',
			// A tag may be written with an underscore, fr_FR as well as fr-FR.
			language: typeof language === 'string' ? findLanguage(language.replaceAll('_', '-')) : null
		};
	};

	return {
		fetchAnswer: async (matrixUserId) => {
			try {
				return await fetchLanguageAnswer(matrixUserId, AbortSignal.timeout(LOOKUP_TIMEOUT_MS));
			} catch (error: unknown) {
				// No answer at all: the server refused, reset or took too long. Its address is read again.
				server = null;
				logger.warn({ error: summarizeError(error) }, 'the language of a person was not read');
				return SERVER_FAILED;
			}
		},
		close: async () => {
			const token = sessionToken;
			sessionToken = null;
			if (token === null) return;
			try {
				await fetchJson(
					`${withoutSlash(homeserverUrl)}/_matrix/client/v3/logout`,
					{
						method: 'POST',
						headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
						body: '{}'
					},
					AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS)
				);
			} catch (error: unknown) {
				logger.warn({ error: summarizeError(error) }, 'the bridge bot did not sign out');
			}
		}
	};
}

// A request that follows no redirect, which would carry its credential to another address.
async function fetchJson(url: string, init: RequestInit, signal: AbortSignal): Promise<HttpAnswer> {
	const response = await fetch(url, { ...init, redirect: 'error', signal });
	return { status: response.status, body: await readJson(response) };
}

async function readJson(response: Response): Promise<unknown> {
	try {
		return await response.json();
	} catch {
		return null;
	}
}

function withoutSlash(url: string): string {
	return url.replace(/\/+$/u, '');
}
