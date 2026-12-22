import { z } from 'zod';

import { httpUrl, isSecureOrLocal } from '../../config.js';
import { makeFailureIds, type HomeserverGateway } from '../../homeserver/gateway.js';
import { findLanguage, type Language } from '../../i18n/languages.js';
import { summarizeError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';

// What asking for a person's language comes to (#352). Only an answer that names a language says
// what the person chose: one of the seven, or another, which the bridge has no texts in. An answer
// that names none, as for a person the server has no profile for or none that holds a language,
// and a server that is not asked or does not answer, say nothing of it, and leave what the bridge
// last knew for them. A server that fails to answer is left alone for a while.
export type LanguageAnswer =
	| { readonly kind: 'language'; readonly language: Language }
	| { readonly kind: 'other' }
	| { readonly kind: 'absent' }
	// The common settings, which keep the language, are not on at the server, so that nothing was asked.
	| { readonly kind: 'off' }
	| { readonly kind: 'unanswered' };

// Where each person's language is kept.
export interface LanguageSource {
	fetchAnswer(matrixUserId: string): Promise<LanguageAnswer>;
	// Ends the session the source holds at the homeserver.
	close(): Promise<void>;
}

export interface TwakeChatSourceDeps {
	// What the lookup asks of the homeserver, whose gateway holds the application service's token and
	// shows it to no one else: its well-known, which names the Twake Chat server, and a session for
	// the bridge bot to show that server in the token's place.
	readonly gateway: Pick<HomeserverGateway, 'fetchClientWellKnown' | 'signInBot' | 'signOutBot'>;
	readonly logger: Logger;
}

// A whole lookup, from the server's address to its answer, past which the bridge goes on without.
const LOOKUP_TIMEOUT_MS = 2_000;
const SIGN_OUT_TIMEOUT_MS = 2_000;
// How long what the homeserver's well-known says is kept before it is read again.
const SERVER_KEPT_MS = 60 * 60 * 1_000;
// The bridge bot signs in under one device, so that its sessions do not pile up at the homeserver.
const DEVICE_ID = 'twake-teams-connect';
const UNANSWERED: LanguageAnswer = { kind: 'unanswered' };
const ABSENT: LanguageAnswer = { kind: 'absent' };
const OTHER: LanguageAnswer = { kind: 'other' };
const OFF: LanguageAnswer = { kind: 'off' };

// The well-known's two entries of the Twake Chat server: where it is, and, under the other, whether
// the common settings of Twake Workplace, which keep the language each person chose, are on.
const wellKnownSchema = z.object({
	't.server': z.object({ base_url: httpUrl }).optional(),
	'app.twake.chat': z.unknown().optional()
});
const commonSettingsSchema = z.object({ common_settings: z.object({ enabled: z.boolean() }) });
const userInfoSchema = z.object({ language: z.unknown().optional() });

// What the well-known said of the Twake Chat server when it was read.
interface TwakeChatServer {
	readonly url: string;
	readonly commonSettingsOn: boolean;
	readonly readAt: number;
}

interface HttpAnswer {
	readonly status: number;
	// The body as JSON, or null when it is none.
	readonly body: unknown;
}

// The organization's Twake Chat server, which keeps a copy of the language each person chose in the
// common settings of Twake Workplace, and answers it at `/_twake/v1/user_info/{userId}` to any
// account of the homeserver, when its common settings are on. The homeserver's well-known names the
// server and says whether they are on, so that no address is set and nobody is asked where they
// are not. The bridge bot signs in at the homeserver as its application service, with a session of
// its own, which it shows the server in place of the application service's token.
export function makeTwakeChatSource(deps: TwakeChatSourceDeps): LanguageSource {
	const { gateway, logger } = deps;
	let server: TwakeChatServer | null = null;
	let sessionToken: string | null = null;

	const fetchServer = async (signal: AbortSignal): Promise<TwakeChatServer | null> => {
		if (server !== null && Date.now() - server.readAt < SERVER_KEPT_MS) return server;
		const read = await gateway.fetchClientWellKnown(signal);
		const parsed = read.ok ? wellKnownSchema.safeParse(read.value) : null;
		const entries = parsed?.success ? parsed.data : null;
		const url = entries?.['t.server']?.base_url ?? null;
		if (url === null) {
			logger.warn(
				read.ok
					? { step: 'well-known', status: 200 }
					: makeFailureIds(read.failure, { step: 'well-known' }),
				'the Twake Chat server was not found'
			);
			return null;
		}
		// The bot's session goes to this address: not in the clear, outside the machine itself.
		if (!isSecureOrLocal(new URL(url))) {
			logger.warn({ step: 'well-known' }, 'the Twake Chat server is neither on HTTPS nor local');
			return null;
		}
		const commonSettings = commonSettingsSchema.safeParse(entries?.['app.twake.chat']);
		const commonSettingsOn = commonSettings.success && commonSettings.data.common_settings.enabled;
		if (!commonSettingsOn) {
			// Said when the well-known is read, which is once an hour, and not for each notice.
			logger.warn(
				{ step: 'well-known', commonSettings: commonSettings.success ? 'off' : 'absent' },
				'the common settings of the Twake Chat server are not on, so that the bridge asks it for no language'
			);
		}
		server = { url, commonSettingsOn, readAt: Date.now() };
		return server;
	};

	const fetchSessionToken = async (signal: AbortSignal): Promise<string | null> => {
		const signedIn = await gateway.signInBot(DEVICE_ID, signal);
		if (!signedIn.ok) {
			logger.warn(
				makeFailureIds(signedIn.failure, { step: 'sign-in' }),
				'the bridge bot could not sign in'
			);
			return null;
		}
		sessionToken = signedIn.value;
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
		const found = await fetchServer(signal);
		if (found === null) return UNANSWERED;
		if (!found.commonSettingsOn) return OFF;
		const token = sessionToken ?? (await fetchSessionToken(signal));
		if (token === null) return UNANSWERED;
		let answer = await fetchUserInfo(found.url, matrixUserId, token, signal);
		if (answer.status === 401) {
			// The homeserver ended the session, as when it signs a device out: the bot signs in again, once.
			sessionToken = null;
			const renewed = await fetchSessionToken(signal);
			if (renewed === null) return UNANSWERED;
			answer = await fetchUserInfo(found.url, matrixUserId, renewed, signal);
		}
		if (answer.status === 404) {
			logger.info(
				{ step: 'user-info', status: 404 },
				'the Twake Chat server has no profile for a person'
			);
			return ABSENT;
		}
		const info = answer.status === 200 ? userInfoSchema.safeParse(answer.body) : null;
		if (!info?.success) {
			logger.warn(
				{ step: 'user-info', status: answer.status },
				'the language of a person was not read'
			);
			return UNANSWERED;
		}
		return readLanguage(info.data.language);
	};

	return {
		fetchAnswer: async (matrixUserId) => {
			try {
				return await fetchLanguageAnswer(matrixUserId, AbortSignal.timeout(LOOKUP_TIMEOUT_MS));
			} catch (error: unknown) {
				// No answer at all: the server refused, reset or took too long. Its address is read again.
				server = null;
				logger.warn({ error: summarizeError(error) }, 'the language of a person was not read');
				return UNANSWERED;
			}
		},
		close: async () => {
			const token = sessionToken;
			sessionToken = null;
			if (token === null) return;
			const signedOut = await gateway.signOutBot(token, AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS));
			if (!signedOut.ok) {
				logger.warn(
					makeFailureIds(signedOut.failure, { step: 'sign-out' }),
					'the bridge bot did not sign out'
				);
			}
		}
	};
}

// What a `language` of the server says: a tag, read as one of the seven or not, or nothing the bridge
// can read as a tag, as when the field is none, null, empty or of another type.
function readLanguage(value: unknown): LanguageAnswer {
	if (typeof value !== 'string' || value === '') return ABSENT;
	// A tag may be written with an underscore, fr_FR as well as fr-FR.
	const language = findLanguage(value.replaceAll('_', '-'));
	return language === null ? OTHER : { kind: 'language', language };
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
