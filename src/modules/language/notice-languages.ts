import type { Language } from '../../i18n/languages.js';
import type { NoticeAudience } from '../../notices.js';
import type { LanguageSource } from './twake-chat.js';

// The language each notice is written in, once the homeserver outbox sends it (#352).
export interface NoticeLanguages {
	fetchLanguage(audience: NoticeAudience): Promise<Language>;
	close(): Promise<void>;
}

export interface NoticeLanguagesDeps {
	readonly bridgeLanguage: Language;
	// Where each person's language is kept; none when the bridge writes in its own language alone.
	readonly source: LanguageSource | null;
	// How long the source is left alone after it failed to answer.
	readonly pauseMs: number;
}

// A person reads their own language, and a room, or a person who chose none of the seven, the
// bridge's. The source is asked each time a notice goes out, so that a person who changes their
// language reads the next one in the new, with no restart; one that failed to answer is left alone
// for a pause, which the notices that meanwhile go out in the bridge's language do not wait for.
export function makeNoticeLanguages(deps: NoticeLanguagesDeps): NoticeLanguages {
	const { bridgeLanguage, source, pauseMs } = deps;
	let pausedUntil = 0;
	return {
		fetchLanguage: async (audience) => {
			if (audience.kind === 'room' || source === null || Date.now() < pausedUntil) {
				return bridgeLanguage;
			}
			const answer = await source.fetchAnswer(audience.matrixUserId);
			if (answer.kind === 'unanswered') {
				if (answer.serverFailed) pausedUntil = Date.now() + pauseMs;
				return bridgeLanguage;
			}
			return answer.language ?? bridgeLanguage;
		},
		close: async () => {
			await source?.close();
		}
	};
}
