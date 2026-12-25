import { CATALOGUES } from '../../src/i18n/catalogue.js';
import type { Language } from '../../src/i18n/languages.js';
import { normalizePageSpaces } from '../../src/i18n/typography.js';
import { escapeHtml } from '../../src/infra/html.js';
import type { SetupStep } from '../../src/platform/schema.js';

// The lines of the page that follows a session, as the page writes them: a label and its value, joined as
// the language joins them, which the catalogue says, with the spaces that the language's page sets.

type Progress = (typeof CATALOGUES)['fr']['connection']['setup']['progress'];

// A line of one of the page's lists.
export function makeListLine(language: Language, label: string, value: string): string {
	return normalizePageSpaces(
		language,
		`<li>${CATALOGUES[language].common.labelled(label, value)}</li>`
	);
}

// The line of a step, with the state that the page gives it.
export function makeStepLine(
	language: Language,
	step: SetupStep,
	state: keyof Progress['states']
): string {
	const { steps, states } = CATALOGUES[language].connection.setup.progress;
	return makeListLine(
		language,
		escapeHtml(steps[step]),
		`<strong>${escapeHtml(states[state])}</strong>`
	);
}

// The line of a person that the session left, by the address of their entry and the reason.
export function makePersonLine(
	language: Language,
	address: string,
	reason: keyof Progress['peopleReasons']
): string {
	const reasons = CATALOGUES[language].connection.setup.progress.peopleReasons;
	return makeListLine(language, `<code>${escapeHtml(address)}</code>`, escapeHtml(reasons[reason]));
}
