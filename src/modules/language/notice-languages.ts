import type { Language } from '../../i18n/languages.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { Metrics } from '../../infra/metrics.js';
import type { NoticeAudience } from '../../notices.js';
import { fetchLastLanguage, saveLastLanguage } from './last-known.js';
import type { LanguageAnswer, LanguageSource } from './twake-chat.js';

// The language each notice is written in, once the homeserver outbox sends it (#352).
export interface NoticeLanguages {
	fetchLanguage(audience: NoticeAudience): Promise<Language>;
	close(): Promise<void>;
}

export interface NoticeLanguagesDeps {
	readonly database: DatabaseHandle;
	readonly metrics: Metrics;
	readonly bridgeLanguage: Language;
	// Where each person's language is kept; none when the bridge writes in its own language alone.
	readonly source: LanguageSource | null;
	// How long the source is left alone after it failed to answer.
	readonly pauseMs: number;
	// A bridge that is being removed asks nobody, so that its last notices depend on no other server:
	// the language it last knew for a person serves.
	readonly isBeingRemoved: boolean;
}

// A room reads the bridge's language. A person reads their own, which the source is asked each
// time a notice goes out, so that one who changes it reads the next notice in the new, with no
// restart. A person who chose none of the seven, which the source answers, reads the bridge's. A
// source that does not answer tells nothing of the person: they read the language it last
// answered for them, which the database keeps, and the bridge's before it ever did. One that
// failed to answer is then left alone for a pause, which the notices meanwhile do not wait for.
export function makeNoticeLanguages(deps: NoticeLanguagesDeps): NoticeLanguages {
	const { database, metrics, bridgeLanguage, source, pauseMs, isBeingRemoved } = deps;
	let pausedUntil = 0;
	return {
		fetchLanguage: async (audience) => {
			if (audience.kind === 'room' || source === null) return bridgeLanguage;
			const { matrixUserId } = audience;
			if (!isBeingRemoved && Date.now() >= pausedUntil) {
				const answer = await source.fetchAnswer(matrixUserId);
				metrics.personLanguages.inc({ outcome: readOutcome(answer) });
				if (answer.kind === 'answered') {
					await saveLastLanguage(database, matrixUserId, answer.language);
					return answer.language ?? bridgeLanguage;
				}
				if (answer.serverFailed) pausedUntil = Date.now() + pauseMs;
			}
			return (await fetchLastLanguage(database, matrixUserId)) ?? bridgeLanguage;
		},
		close: async () => {
			await source?.close();
		}
	};
}

// What the bridge counts of an answer: a language of the seven, none, or no answer at all.
export type PersonLanguageOutcome = 'language' | 'none' | 'unanswered';

// A server that answers under a field the bridge does not read shows as a rise of `none` and none
// of `language`.
function readOutcome(answer: LanguageAnswer): PersonLanguageOutcome {
	if (answer.kind === 'unanswered') return 'unanswered';
	return answer.language === null ? 'none' : 'language';
}
