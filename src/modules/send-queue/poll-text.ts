import type { MatrixPoll } from '../../homeserver/events.js';
import { CATALOGUES } from '../../i18n/catalogue.js';
import type { Language } from '../../i18n/languages.js';

// What a poll reads as in Teams (#120): its question, its answers by their numbers, each on a line of
// its own, then how to answer, since nobody votes there. The Teams users of the chat read it: it is
// in the bridge's language.
export function describePoll({ question, answers }: MatrixPoll, language: Language): string {
	const { common, poll } = CATALOGUES[language];
	return [
		common.labelled(poll.label, question),
		...answers.map((answer, index) => `${String(index + 1)}. ${answer}`),
		poll.howToAnswer
	].join('\n');
}
