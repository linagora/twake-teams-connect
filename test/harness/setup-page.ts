import { CATALOGUES } from '../../src/i18n/catalogue.js';
import type { Language } from '../../src/i18n/languages.js';
import { normalizePageSpaces } from '../../src/i18n/typography.js';
import { escapeHtml } from '../../src/infra/html.js';
import type { SetupPageView } from '../../src/platform/connections/setup-run.js';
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

// The steps of a partner tenant's session.
const PLAN = [
	'application',
	'grant',
	'invitation',
	'assignment',
	'requirement',
	'cleanup'
] as const;

// The view of the page that follows a session, as a test renders it without a platform: a partner tenant's
// session that did every step for nobody, with what the test changes.
export function makeSetupView(overrides: Partial<SetupPageView> = {}): SetupPageView {
	return {
		organization: 'org.example.com',
		role: 'partner',
		tenantName: 'Fabrikam Partners',
		kind: 'connect',
		bridgeProgress: 'waiting',
		appId: '00000000-0000-0000-0000-00000000a001',
		state: 'ended',
		plan: PLAN,
		done: PLAN,
		left: [],
		leftAgain: [],
		running: null,
		failedStep: null,
		refusal: null,
		isBridgeRemoved: false,
		named: 0,
		invited: 0,
		assigned: 0,
		unassigned: 0,
		kept: 0,
		deleted: 0,
		guestsKept: 0,
		optionalConsents: [],
		people: [],
		finishUrl: null,
		...overrides
	};
}
