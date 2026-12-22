import type { Language } from '../../i18n/languages.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { Metrics } from '../../infra/metrics.js';
import type { NoticeAudience } from '../../notices.js';
import type { Allowlist } from '../link/allowlist.js';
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
	// The bridge keeps a language only for a person the allowlist names. It writes to any other in
	// the language the source answers, as to one it tells that they are not on the allowlist, or that
	// their links ended, and keeps none of it: what it kept goes when the allowlist stops naming them.
	readonly allowlist: Allowlist;
}

// A room reads the bridge's language. A person reads their own, which the source is asked each
// time a notice goes out, so that one who changes it reads the next notice in the new, with no
// restart. A person who chose a language of none of the seven reads the bridge's, whatever they
// read before. An answer that names no language, a source that is not asked and one that does not
// answer tell nothing of what the person chose: they read the language the source last named for
// them, which the database keeps for a person the allowlist names, and the bridge's before it ever
// did. A source that failed to answer is then left alone for a pause, which the notices meanwhile do
// not wait for.
export function makeNoticeLanguages(deps: NoticeLanguagesDeps): NoticeLanguages {
	const { database, metrics, bridgeLanguage, source, pauseMs, isBeingRemoved, allowlist } = deps;
	let pausedUntil = 0;
	const readKnownLanguage = async (matrixUserId: string): Promise<Language> =>
		(await fetchLastLanguage(database, matrixUserId)) ?? bridgeLanguage;
	const keepLanguage = async (matrixUserId: string, language: Language | null): Promise<void> => {
		if (allowlist.findUser(matrixUserId) !== null) {
			await saveLastLanguage(database, matrixUserId, language);
		}
	};
	return {
		fetchLanguage: async (audience) => {
			if (audience.kind === 'room' || source === null) return bridgeLanguage;
			const { matrixUserId } = audience;
			if (isBeingRemoved || Date.now() < pausedUntil) return readKnownLanguage(matrixUserId);
			const answer = await source.fetchAnswer(matrixUserId);
			metrics.personLanguages.inc({ outcome: answer.kind });
			switch (answer.kind) {
				case 'language':
					await keepLanguage(matrixUserId, answer.language);
					return answer.language;
				case 'other':
					await keepLanguage(matrixUserId, null);
					return bridgeLanguage;
				case 'unanswered':
					pausedUntil = Date.now() + pauseMs;
					return readKnownLanguage(matrixUserId);
				case 'absent':
				case 'off':
					return readKnownLanguage(matrixUserId);
			}
		},
		close: async () => {
			await source?.close();
		}
	};
}

// What the bridge counts of an answer, as the answer is: a language of the seven, one of none of
// them, none named, nobody asked, or no answer at all. A server that answers under a field the
// bridge does not read shows as a rise of `absent` and none of `language`.
export type PersonLanguageOutcome = LanguageAnswer['kind'];
