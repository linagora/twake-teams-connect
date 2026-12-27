import { CATALOGUES, UPDATE_FAILURES, type UpdateFailure } from '../../i18n/catalogue.js';
import { FORMATS } from '../../i18n/formats.js';
import type { Language } from '../../i18n/languages.js';
import { escapeHtml } from '../../infra/html.js';
import { renderDocument, type RenderedPage } from '../../infra/pages.js';
import { SIGN_IN_SCOPES } from '../../product/port.js';
import type { ConnectionFailure, ConnectionRole, SetupStep } from '../schema.js';
import {
	OPTIONAL_CONSENT_SCOPES,
	OPTIONAL_CONSENTS,
	type OptionalConsent
} from './optional-consents.js';
import type { SetupPageView } from './setup-run.js';
import { GRANT_SCOPE, listSessionScopes, type OnboardingScope } from './setup-microsoft.js';
import type { BridgeProgress } from './tenants.js';

// The pages a connection URL opens, and the callbacks of Microsoft end on, which the platform
// renders: a tenant admin has no Twake account and runs no application. Each is in the language
// the browser prefers among the seven.

const FAILURE_STATUS: Readonly<Record<ConnectionFailure, number>> = {
	unknown: 404,
	used: 410,
	expired: 410,
	revoked: 410,
	'step expired': 400,
	'other browser': 403,
	'bridge unavailable': 503,
	'home tenant exists': 409,
	'consent refused': 400,
	'sign-in refused': 400,
	'other tenant': 403,
	'unusable organization': 502,
	'already connected': 409,
	'name taken': 409,
	'credentials rejected': 500,
	'microsoft unavailable': 502,
	'not connected': 500,
	'setup running': 409,
	'no tenant setup': 409
};

// Where the page goes where the platform also sets the tenant up: its button, which sends the browser
// to the onboarding app's page, and its link to the way by hand, which is the LINAGORA app's consent.
export interface SetupLinks {
	readonly continuePath: string;
	readonly byHandPath: string;
}

export interface ConnectPageView {
	readonly organization: string;
	readonly role: ConnectionRole;
	readonly expiresAt: Date;
	// The addresses of the people whom the organization admin chose with the URL, which a tenant admin reads
	// before they sign in, or none.
	readonly addresses: readonly string[];
	// Where the button goes, on the platform: it sends the browser to Microsoft's admin consent.
	readonly continuePath: string;
	readonly setup: SetupLinks | null;
}

function renderAddresses(addresses: readonly string[]): string {
	const items = addresses.map((address) => `<li><code>${escapeHtml(address)}</code></li>`);
	return `<ul>${items.join('')}</ul>`;
}

// Whose accounts the steps left to do by hand are for, or nothing where the organization chose nobody.
function renderPeopleByHand(language: Language, addresses: readonly string[]): readonly string[] {
	return addresses.length === 0
		? []
		: [
				`<p>${escapeHtml(CATALOGUES[language].connection.peopleByHand)}</p>`,
				renderAddresses(addresses)
			];
}

export function renderConnectPage(language: Language, view: ConnectPageView): RenderedPage {
	const text = CATALOGUES[language].connection;
	const permissions = SIGN_IN_SCOPES.map(
		(scope) => `<li><code>${escapeHtml(scope)}</code> ${escapeHtml(text.permissions[scope])}</li>`
	);
	if (view.setup !== null) return renderSetupConnectPage(language, view, view.setup, permissions);
	const next = text.next.map((step) => `<li>${escapeHtml(step)}</li>`);
	return {
		status: 200,
		language,
		html: renderDocument(language, text.connectTitle, [
			`<h1>${escapeHtml(text.connectTitle)}</h1>`,
			`<p>${escapeHtml(text.connectIntro(view.organization, text.rolePhrase[view.role]))}</p>`,
			`<p>${escapeHtml(text.roleExplanation[view.role])}</p>`,
			`<h2>${escapeHtml(text.permissionsTitle)}</h2>`,
			`<p>${escapeHtml(text.permissionsIntro)}</p>`,
			`<ul>${permissions.join('')}</ul>`,
			`<h2>${escapeHtml(text.nextTitle)}</h2>`,
			`<ol>${next.join('')}</ol>`,
			...renderPeopleByHand(language, view.addresses),
			`<p><a class="continue" href="${escapeHtml(view.continuePath)}">${escapeHtml(text.continueLabel)}</a></p>`,
			`<p class="note">${escapeHtml(text.validity(view.expiresAt, FORMATS[language]))}</p>`
		])
	};
}

// The page of a platform that also sets the tenant up: what the session does, the permissions of the
// onboarding app, which Microsoft's page shows, and the six that the platform grants the LINAGORA app
// for the whole tenant, which Microsoft's page does not show.
function renderSetupConnectPage(
	language: Language,
	view: ConnectPageView,
	setup: SetupLinks,
	permissions: readonly string[]
): RenderedPage {
	const text = CATALOGUES[language].connection;
	const onboarding = listSessionScopes(view.role).map(
		(scope) =>
			`<li><code>${escapeHtml(scope)}</code> ${escapeHtml(text.setup.onboardingPermissions[scope])}</li>`
	);
	const next = text.setup.next.map((step) => `<li>${escapeHtml(step)}</li>`);
	return {
		status: 200,
		language,
		html: renderDocument(language, text.connectTitle, [
			`<h1>${escapeHtml(text.connectTitle)}</h1>`,
			`<p>${escapeHtml(text.connectIntro(view.organization, text.rolePhrase[view.role]))}</p>`,
			`<p>${escapeHtml(text.roleExplanation[view.role])}</p>`,
			`<h2>${escapeHtml(text.setup.title)}</h2>`,
			`<p>${escapeHtml(text.setup.intro)}</p>`,
			`<p>${escapeHtml(view.role === 'home' ? text.setup.homeIntro : text.setup.partnerIntro)}</p>`,
			...(view.addresses.length === 0
				? []
				: [
						`<p>${escapeHtml(text.setup.peopleIntro[view.role])}</p>`,
						renderAddresses(view.addresses)
					]),
			`<p>${escapeHtml(text.setup.roles)}</p>`,
			`<h2>${escapeHtml(text.setup.onboardingTitle)}</h2>`,
			`<p>${escapeHtml(text.setup.onboardingIntro)}</p>`,
			`<ul>${onboarding.join('')}</ul>`,
			`<h2>${escapeHtml(text.setup.grantTitle)}</h2>`,
			`<p>${escapeHtml(text.setup.grantIntro)}</p>`,
			`<ul>${permissions.join('')}</ul>`,
			`<h2>${escapeHtml(text.nextTitle)}</h2>`,
			`<ol>${next.join('')}</ol>`,
			// The button goes to the platform as a form, with the optional permissions that the person ticks: the
			// session of a connection URL grants the app its permissions anyway, so that a box asks nothing more
			// of the sign-in. The way by hand is a link of its own, which adds nothing to the grant.
			`<form method="get" action="${escapeHtml(setup.continuePath)}">`,
			'<input type="hidden" name="form" value="setup">',
			...renderOptionalSection(language, {
				offered: OPTIONAL_CONSENTS,
				given: [],
				asksGrant: false
			}),
			`<p><button class="continue" type="submit">${escapeHtml(text.continueLabel)}</button></p>`,
			'</form>',
			`<p class="note">${escapeHtml(text.setup.byHand)} <a href="${escapeHtml(setup.byHandPath)}">${escapeHtml(text.setup.byHandLabel)}</a></p>`,
			`<p class="note">${escapeHtml(text.validity(view.expiresAt, FORMATS[language]))}</p>`
		]),
		hasForm: true
	};
}

// A sentence that a page says above what it is about, with the one that follows it where there is one: above a
// box whose tick came back with the page because its list changed, and above the steps of a session that left
// again what the one before it had left.
function renderAlert(sentence: string, next: string | null): string {
	const said = next === null ? sentence : `${sentence} ${next}`;
	return `<p role="alert"><strong>${escapeHtml(said)}</strong></p>`;
}

// The section of the optional permissions: one box for each that the grant is not recorded to hold, each
// unticked, with its permission and what it lets the bridge do, and a line for those already recorded.
// A tick makes the session of an update URL ask for the permission to grant, which the section says where
// it does not ask for it already. Nothing is said of the other organizations that share the tenant's grant.
function renderOptionalSection(
	language: Language,
	{
		offered,
		given,
		asksGrant
	}: {
		readonly offered: readonly OptionalConsent[];
		readonly given: readonly OptionalConsent[];
		readonly asksGrant: boolean;
	}
): string[] {
	const { optional } = CATALOGUES[language].connection;
	if (offered.length === 0 && given.length === 0) return [];
	return [
		`<h2>${escapeHtml(optional.title)}</h2>`,
		...(offered.length === 0 ? [] : [`<p>${escapeHtml(optional.intro)}</p>`]),
		...(offered.length > 0 && asksGrant
			? [`<p class="note">${escapeHtml(optional.grantNote)}</p>`]
			: []),
		...(given.length === 0
			? []
			: [
					`<p>${escapeHtml(optional.given(given.map((word) => optional.consents[word].name).join(', ')))}</p>`
				]),
		...offered.flatMap((word) => [
			`<p><label><input type="checkbox" name="${word}" value="1"> ${escapeHtml(optional.consents[word].label)}</label> (<code>${escapeHtml(OPTIONAL_CONSENT_SCOPES[word])}</code>)</p>`,
			`<p class="note">${escapeHtml(optional.consents[word].text)}</p>`
		]),
		...(offered.length === 0 ? [] : [`<p class="note">${escapeHtml(optional.unticked)}</p>`])
	];
}

export interface UpdatePageView {
	readonly organization: string;
	readonly role: ConnectionRole;
	readonly expiresAt: Date;
	// The addresses of the people whose accounts the session sets up, in the allowlist's order: its
	// changes waiting, which a tenant admin reads before they sign in.
	readonly addresses: readonly string[];
	// The addresses of the accounts that left and only lose their assignment, whose assignments the session
	// removes, in lowercase. The page says nothing of an account that another organization names too, as it
	// is read before the sign-in by whoever holds the URL.
	readonly departures: readonly string[];
	// The addresses of the guest accounts that the setup made for people who left, which the box of the
	// deletion covers, and the digest of the list, which a tick sends back, or none where the page has no box.
	readonly guests: readonly string[];
	readonly guestsDigest: string | null;
	// Whether the list of guest accounts changed while the page was open: the platform found another list than
	// the one that a tick named, and sent the browser back here, with no sign-in.
	readonly isListChanged: boolean;
	// The optional permissions that the page offers as boxes, which the grant is not recorded to hold, and
	// those that the record says it holds, which the page only names.
	readonly consentsOffered: readonly OptionalConsent[];
	readonly consentsGiven: readonly OptionalConsent[];
	// The permissions that the session asks for: the ones its changes need.
	readonly scopes: readonly OnboardingScope[];
	// Where the button goes: it sends the browser to the onboarding app's page.
	readonly continuePath: string;
}

// The page of an update URL: the changes waiting in the tenant, why Microsoft asks for the onboarding
// app's consent again, the permissions that the session asks for, and what follows. It has no way by
// hand: the tenant has consented to the LINAGORA app already.
export function renderUpdatePage(language: Language, view: UpdatePageView): RenderedPage {
	const text = CATALOGUES[language].connection;
	const { update } = text;
	const permissions = view.scopes.map(
		(scope) =>
			`<li><code>${escapeHtml(scope)}</code> ${escapeHtml(text.setup.onboardingPermissions[scope])}</li>`
	);
	const next = [text.setup.next[0], update.apply, text.setup.next[2]].map(
		(step) => `<li>${escapeHtml(step)}</li>`
	);
	// A box is on the page where there are guest accounts to delete or an optional permission to give.
	const hasBoxes = view.guestsDigest !== null || view.consentsOffered.length > 0;
	// A tick of an optional permission adds the permission to grant to what the sign-in asks, unless the page
	// lists it already, which it does where the tenant's last session left the step `grant`.
	const tickAsksGrant = !view.scopes.includes(GRANT_SCOPE);
	// What a tick that came back with the page says besides: where the page still has a box of the optional
	// permissions, that no box is ticked now.
	const ticksCleared = view.consentsOffered.length > 0 ? update.ticksCleared : null;
	return {
		status: 200,
		language,
		html: renderDocument(language, update.title, [
			`<h1>${escapeHtml(update.title)}</h1>`,
			`<p>${escapeHtml(update.intro(view.organization, text.rolePhrase[view.role]))}</p>`,
			`<h2>${escapeHtml(update.changesTitle)}</h2>`,
			...(view.addresses.length === 0 && view.departures.length === 0
				? [`<p>${escapeHtml(update.noChanges)}</p>`]
				: []),
			...(view.addresses.length === 0
				? []
				: [
						`<p>${escapeHtml(update.changesIntro[view.role])}</p>`,
						renderAddresses(view.addresses)
					]),
			...(view.departures.length === 0
				? []
				: [`<p>${escapeHtml(update.leftIntro)}</p>`, renderAddresses(view.departures)]),
			`<h2>${escapeHtml(update.againTitle)}</h2>`,
			`<p>${escapeHtml(update.again)}</p>`,
			`<p>${escapeHtml(text.setup.roles)}</p>`,
			`<h2>${escapeHtml(text.setup.onboardingTitle)}</h2>`,
			`<p>${escapeHtml(text.setup.onboardingIntro)}</p>`,
			`<ul>${permissions.join('')}</ul>`,
			`<h2>${escapeHtml(text.nextTitle)}</h2>`,
			`<ol>${next.join('')}</ol>`,
			...(hasBoxes
				? [
						// The boxes and the button go to the platform as a form, which it answers with a page that
						// redirects, and a link with a redirect. A tick of the deletion sends the digest of the list
						// above it, which the platform compares with what it finds, and a tick of a permission its
						// word, of which the platform keeps the ones it offers: no tick consents to anything else.
						`<form method="get" action="${escapeHtml(view.continuePath)}">`,
						'<input type="hidden" name="form" value="setup">',
						...(view.guestsDigest === null
							? // The tick named a list that is empty now: the box is gone, and the person is told why.
								view.isListChanged
								? [renderAlert(update.deleteGone, ticksCleared)]
								: []
							: [
									`<h2>${escapeHtml(update.deleteTitle)}</h2>`,
									...(view.isListChanged ? [renderAlert(update.deleteChanged, ticksCleared)] : []),
									`<p>${escapeHtml(update.deleteIntro)}</p>`,
									renderAddresses(view.guests),
									// The accounts listed above that the box does not cover, whatever the reason: the
									// page does not say it, which would tell who reads it that another organization
									// names one.
									...(view.departures.some((address) => !view.guests.includes(address))
										? [`<p>${escapeHtml(update.deleteOthers)}</p>`]
										: []),
									`<p><label><input type="checkbox" name="deleteGuests" value="${escapeHtml(view.guestsDigest)}"> ${escapeHtml(update.deleteLabel)}</label></p>`,
									`<p class="note">${escapeHtml(update.deleteNote)}</p>`,
									`<p class="note">${escapeHtml(update.deleteUnticked)}</p>`
								]),
						...renderOptionalSection(language, {
							offered: view.consentsOffered,
							given: view.consentsGiven,
							asksGrant: tickAsksGrant
						}),
						`<p><button class="continue" type="submit">${escapeHtml(text.continueLabel)}</button></p>`,
						'</form>'
					]
				: [
						// The tick named a list that is empty now, and no box is left on the page: the person is told why.
						...(view.isListChanged ? [renderAlert(update.deleteGone, null)] : []),
						...renderOptionalSection(language, {
							offered: [],
							given: view.consentsGiven,
							asksGrant: tickAsksGrant
						}),
						`<p><a class="continue" href="${escapeHtml(view.continuePath)}">${escapeHtml(text.continueLabel)}</a></p>`
					]),
			`<p class="note">${escapeHtml(update.validity(view.expiresAt, FORMATS[language]))}</p>`
		]),
		hasForm: hasBoxes
	};
}

// The page that answers a form of the platform's: it sends the browser on to Microsoft at once, and holds
// the same address as a link for a browser that does not follow a refresh.
export function renderRedirectPage(language: Language, url: string): RenderedPage {
	const text = CATALOGUES[language].connection;
	return {
		status: 200,
		language,
		html: renderDocument(
			language,
			text.continueLabel,
			[
				`<p><a class="continue" href="${escapeHtml(url)}">${escapeHtml(text.continueLabel)}</a></p>`
			],
			{ url }
		)
	};
}

export interface ConnectedPageView {
	readonly organization: string;
	readonly role: ConnectionRole;
	readonly tenantName: string;
	readonly progress: BridgeProgress;
	// The addresses that the URL's page listed, since the URL that was used opens no page any more.
	readonly addresses: readonly string[];
	// The platform's app registration, which the partner tenant's script takes as its -AppId.
	readonly appId: string;
}

export function renderConnectedPage(language: Language, view: ConnectedPageView): RenderedPage {
	const text = CATALOGUES[language].connection;
	const steps =
		view.role === 'home'
			? [text.requireAssignmentStep, text.assignStep]
			: [text.requireAssignmentStep, text.inviteStep, text.assignGuestsStep];
	return {
		status: 200,
		language,
		html: renderDocument(language, text.connectedTitle, [
			`<h1>${escapeHtml(text.connectedTitle)}</h1>`,
			`<p>${escapeHtml(text.connectedIntro(view.tenantName, view.organization, text.rolePhrase[view.role]))}</p>`,
			`<p>${escapeHtml(text.progress[view.progress])}</p>`,
			`<h2>${escapeHtml(text.leftTitle)}</h2>`,
			`<p>${escapeHtml(text.leftIntro)}</p>`,
			`<ol>${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`,
			...renderPeopleByHand(language, view.addresses),
			...(view.role === 'partner' ? [`<p>${escapeHtml(text.script(view.appId))}</p>`] : [])
		])
	};
}

// How often a page that follows a running setup asks the browser to read itself again, which needs no
// script: a refresh by hand does as well.
const REFRESH_SECONDS = 3;

// The page that follows a session, at an address that only the browser that started the session
// reads: the steps as they run, then what was done, the people it left and what is left to do by
// hand.
export function renderSetupPage(language: Language, view: SetupPageView): RenderedPage {
	const text = CATALOGUES[language].connection;
	const progress = text.setup.progress;
	const isRunning = view.state === 'running';
	// A step that an ended setup did not do is left to do, whether it failed or came after one that did.
	const stateOf = (step: SetupStep): 'waiting' | 'running' | 'done' | 'left' => {
		if (view.done.includes(step)) return 'done';
		if (!isRunning) return 'left';
		return view.running === step ? 'running' : 'waiting';
	};
	// A session that found no entry of the allowlist naming the tenant assigned nobody, and required
	// assignment: besides the tenant's Global Administrators, only the accounts that the app had assigned
	// before sign in, until the people added later have theirs assigned, which the session of an update URL
	// does. An update session that finds nobody waiting says nothing of the kind: the people of an earlier
	// session are assigned.
	const hasNobodyNamed = view.kind === 'connect' && view.named === 0;
	// The word the page gives a step: a step of the invitations or of the assignments that a session did for
	// nobody is done, and did nothing, which "done" would hide. The assignments made for every account that a
	// partner tenant's session found are left for the people who have none yet, whom the count below the steps
	// shows. It is the page's word only: the record of the session keeps the step done.
	const wordOf = (step: SetupStep): keyof typeof progress.states => {
		const state = stateOf(step);
		if (state !== 'done') return state;
		if ((step === 'invitation' || step === 'assignment') && hasNobodyNamed) return 'nobody';
		return step === 'assignment' && view.assigned < view.named ? 'left' : state;
	};
	// A label and its value are joined by the language's own punctuation, which the catalogue knows.
	const { labelled } = CATALOGUES[language].common;
	const steps = view.plan.map(
		(step) =>
			`<li>${labelled(escapeHtml(progress.steps[step]), `<strong>${escapeHtml(progress.states[wordOf(step)])}</strong>`)}</li>`
	);
	const people = view.people.map(
		({ address, reason }) =>
			`<li>${labelled(`<code>${escapeHtml(address)}</code>`, escapeHtml(progress.peopleReasons[reason]))}</li>`
	);
	const isNobodyNamed = hasNobodyNamed && view.done.includes('assignment');
	// The invitations that Microsoft stopped, or that the platform's stop cut short: a person left for
	// their address alone, whom the list names, is not one.
	const isInviteLeft =
		view.plan.includes('invitation') &&
		stateOf('invitation') !== 'done' &&
		view.left.find(({ step }) => step === 'invitation')?.reason !== 'people left';
	// What the tenant admin does by hand: what the session did not do, with the people it left. Where
	// guest accounts are still to invite, they are the ones to assign.
	// Nothing is left to do by hand for a bridge that the organization removed: what the session did stays.
	const byHand = view.isBridgeRemoved
		? []
		: [
				...(stateOf('requirement') === 'done' ? [] : [text.requireAssignmentStep]),
				...(isInviteLeft ? [text.inviteStep] : []),
				...(stateOf('assignment') !== 'done' || view.people.length > 0 || isInviteLeft
					? [isInviteLeft ? text.assignGuestsStep : text.assignStep]
					: [])
			];
	const listByHand = (steps: readonly string[]): string =>
		`<ol>${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`;
	const script = view.role === 'partner' ? [`<p>${escapeHtml(text.script(view.appId))}</p>`] : [];
	// What comes after a session that found nobody: nothing to do before the update URL that the organization
	// sends once its allowlist names people for the tenant. The steps by hand do the same without one.
	const next =
		isRunning || view.isBridgeRemoved || !isNobodyNamed
			? []
			: [
					`<h2>${escapeHtml(progress.nextTitle)}</h2>`,
					`<p>${escapeHtml(progress.nobody[view.role])}</p>`,
					// False where that step is left, whose own closing words say that every account signs in.
					...(stateOf('requirement') === 'done'
						? [`<p>${escapeHtml(progress.nobodyUntilThen)}</p>`]
						: []),
					`<h2>${escapeHtml(progress.nextByHandTitle)}</h2>`,
					`<p>${escapeHtml(progress.nextByHandIntro)}</p>`,
					listByHand(
						view.role === 'partner' ? [text.inviteStep, text.assignGuestsStep] : [text.assignStep]
					),
					...script
				];
	// The steps that Microsoft refused, as it does when the account lacks a role, with the roles that the step
	// needs: the page cannot tell that cause from a setting of the tenant that refuses an account with the role.
	const withRoles = view.left.filter(({ roles }) => roles.length > 0);
	// A session that left a step, or that a stop of the platform cut short, leaves the setup to finish, though
	// the tenant is the bridge's all the same: the page's title says so, and its first sentence the rest. A
	// bridge that the organization removed has no tenant any more, and starts no more: the page says neither.
	const isStopped = !isRunning && view.isBridgeRemoved;
	const isUnfinished =
		!isRunning && !isStopped && (view.state === 'interrupted' || view.failedStep !== null);
	const title = isRunning
		? progress.title
		: isStopped
			? progress.stoppedTitle
			: isUnfinished
				? progress.unfinishedTitle
				: text.connectedTitle;
	// The optional permissions that no session found in the grant, which a box left unticked did not give:
	// said where the grant is made, since it is what a later session adds them to.
	const consentsMissing =
		!isRunning && !view.isBridgeRemoved && stateOf('grant') === 'done'
			? OPTIONAL_CONSENTS.filter((word) => !view.optionalConsents.includes(word))
			: [];
	const listConsents = (words: readonly OptionalConsent[]): string =>
		words.map((word) => text.optional.consents[word].name).join(', ');
	// Microsoft's refusal of an invitation names the cause, which the words of the step left would only blur,
	// unless there are people left too, whom those words speak of.
	const isRefusalEnough =
		view.refusal !== null && view.failedStep === 'invitation' && view.people.length === 0;
	// A bridge removed comes first, whatever ended the session: the page lists nothing to do by hand then,
	// where the words of a stop of the platform send to what it lists.
	const closing = view.isBridgeRemoved
		? progress.bridgeRemoved
		: view.state === 'interrupted'
			? progress.interrupted
			: view.failedStep !== null
				? isRefusalEnough
					? null
					: text.setup.incomplete[view.failedStep]
				: view.kind === 'update'
					? text.update.done
					: text.setup.done;
	// The steps that a role may mend, with the roles of each.
	const roles =
		withRoles.length === 0
			? null
			: `<ul>${withRoles
					.map(
						({ step, roles: names }) =>
							`<li>${labelled(
								escapeHtml(progress.steps[step]),
								names.map((role) => escapeHtml(progress.roleNames[role])).join(' / ')
							)}</li>`
					)
					.join('')}</ul>`;
	// The way to finish with the update URL, in the order that a role asks for: a tenant admin who opens the
	// URL before their account holds the role comes back to this same page.
	const makeFinish = ({
		url,
		expiresAt
	}: NonNullable<SetupPageView['finishUrl']>): readonly string[] => {
		const link = `<p><a href="${escapeHtml(url)}"><code>${escapeHtml(url)}</code></a></p>`;
		const terms = `<p>${escapeHtml(progress.finishTerms(expiresAt, FORMATS[language]))}</p>`;
		return roles === null
			? [`<p>${escapeHtml(progress.finishOnceMended)}</p>`, link, terms]
			: [
					`<p>${escapeHtml(progress.rolesIntro)}</p>`,
					`<ol><li>${escapeHtml(progress.rolesWhere)}${roles}</li>`,
					`<li>${escapeHtml(progress.finishWait)}</li>`,
					`<li>${escapeHtml(progress.finishOpen)}${link}</li></ol>`,
					terms,
					`<p class="note">${escapeHtml(progress.finishWho)}</p>`
				];
	};
	const finishUrl = isRunning || view.isBridgeRemoved ? null : view.finishUrl;
	return {
		status: 200,
		language,
		html: renderDocument(
			language,
			title,
			[
				`<h1>${escapeHtml(title)}</h1>`,
				...(isStopped
					? []
					: [
							`<p>${escapeHtml(text.connectedIntro(view.tenantName, view.organization, text.rolePhrase[view.role]))}</p>`
						]),
				...(isUnfinished && view.leftAgain.length > 0
					? [
							renderAlert(
								progress.leftAgain(view.leftAgain.map((step) => progress.steps[step])),
								withRoles.some(({ step }) => view.leftAgain.includes(step))
									? progress.leftAgainRole
									: null
							)
						]
					: []),
				...(isStopped || view.bridgeProgress === null
					? []
					: [`<p>${escapeHtml(text.progress[view.bridgeProgress])}</p>`]),
				...(isRunning ? [`<p class="note">${escapeHtml(progress.running)}</p>`] : []),
				`<h2>${escapeHtml(progress.stepsTitle)}</h2>`,
				`<ol>${steps.join('')}</ol>`,
				...(view.named > 0 && !isRunning
					? [
							...(view.plan.includes('invitation')
								? [`<p>${escapeHtml(progress.invited(view.invited))}</p>`]
								: []),
							`<p>${escapeHtml(progress.assigned(view.assigned, view.named))}</p>`
						]
					: []),
				...(view.unassigned > 0 && !isRunning
					? [`<p>${escapeHtml(progress.unassigned(view.unassigned))}</p>`]
					: []),
				...(view.kept > 0 && !isRunning ? [`<p>${escapeHtml(progress.kept(view.kept))}</p>`] : []),
				...(view.deleted > 0 && !isRunning
					? [`<p>${escapeHtml(progress.deleted(view.deleted))}</p>`]
					: []),
				...(view.guestsKept > 0 && !isRunning
					? [`<p>${escapeHtml(progress.guestsKept(view.guestsKept))}</p>`]
					: []),
				...(view.optionalConsents.length > 0 && !isRunning
					? [`<p>${escapeHtml(progress.optionalHeld(listConsents(view.optionalConsents)))}</p>`]
					: []),
				...(consentsMissing.length > 0
					? [`<p>${escapeHtml(progress.optionalMissing(listConsents(consentsMissing)))}</p>`]
					: []),
				...(people.length === 0
					? []
					: [
							`<h2>${escapeHtml(progress.peopleTitle)}</h2>`,
							`<p>${escapeHtml(progress.peopleIntro)}</p>`,
							`<ul>${people.join('')}</ul>`
						]),
				...(view.refusal === null || isRunning
					? []
					: [`<p>${escapeHtml(progress.refusals[view.refusal])}</p>`]),
				...(isRunning || closing === null ? [] : [`<p>${escapeHtml(closing)}</p>`]),
				// A page whose update URL was used, or has expired, still names the roles.
				...(isRunning || view.isBridgeRemoved || roles === null || finishUrl !== null
					? []
					: [
							`<h2>${escapeHtml(progress.rolesTitle)}</h2>`,
							`<p>${escapeHtml(progress.rolesIntro)}</p>`,
							`<p>${escapeHtml(progress.rolesWhere)}</p>`,
							roles
						]),
				...(finishUrl === null
					? []
					: [`<h2>${escapeHtml(progress.finishTitle)}</h2>`, ...makeFinish(finishUrl)]),
				...(!isRunning && byHand.length > 0
					? [
							`<h2>${escapeHtml(finishUrl === null ? text.leftTitle : progress.finishByHandTitle)}</h2>`,
							// "Until you require assignment, Microsoft lets every account of your tenant sign in":
							// false where the requirement is made.
							...(stateOf('requirement') === 'done'
								? []
								: [`<p>${escapeHtml(text.leftIntro)}</p>`]),
							listByHand(byHand),
							// The script does the steps of both lists: it is named once, under the last one.
							...(next.length === 0 ? script : [])
						]
					: []),
				...next
			],
			isRunning ? REFRESH_SECONDS : null
		)
	};
}

// The page of a setup that is not for this browser, that is no more or that never was, which says the
// same for each, so that its address tells a browser that did not start the setup nothing.
export function renderSetupElsewherePage(language: Language): RenderedPage {
	const { elsewhereTitle, elsewhereMessage } = CATALOGUES[language].connection.setup.progress;
	return {
		status: 404,
		language,
		html: renderDocument(language, elsewhereTitle, [
			`<h1>${escapeHtml(elsewhereTitle)}</h1>`,
			`<p>${escapeHtml(elsewhereMessage)}</p>`
		])
	};
}

// The role that an account may lack where the onboarding app did not get the consent. Microsoft documents no
// error that tells an account that may not consent from a tenant admin who declines, so that the page says
// when the role is the cause.
function renderMissingRole(language: Language): string {
	const { missingRole, roles } = CATALOGUES[language].connection.setup;
	return `<p>${escapeHtml(`${missingRole} ${roles}`)}</p>`;
}

// Where the onboarding app did not get the consent, a tenant admin opens the connection URL again, or goes
// on by hand with the consent to the LINAGORA app, at the address that carries the leg already saved for
// Microsoft's answer.
export function renderDeclinedPage(language: Language, consentUrl: string): RenderedPage {
	const { failures, setup } = CATALOGUES[language].connection;
	const { title } = failures['consent refused'];
	return {
		status: 200,
		language,
		html: renderDocument(language, title, [
			`<h1>${escapeHtml(title)}</h1>`,
			`<p>${escapeHtml(setup.declinedMessage)}</p>`,
			renderMissingRole(language),
			`<p>${escapeHtml(setup.declinedByHand)}</p>`,
			`<p><a class="continue" href="${escapeHtml(consentUrl)}">${escapeHtml(setup.declinedLabel)}</a></p>`
		])
	};
}

function isUpdateFailure(failure: ConnectionFailure): failure is UpdateFailure {
	return (UPDATE_FAILURES as readonly string[]).includes(failure);
}

// The page of a failure, in the words of an update URL's where it has them: a failure that says that a
// tenant connects or is connected would be false of a tenant that is connected already.
export function renderFailurePage(
	language: Language,
	failure: ConnectionFailure,
	isUpdate = false
): RenderedPage {
	const text = CATALOGUES[language].connection;
	const { title, message } =
		isUpdate && isUpdateFailure(failure) ? text.updateFailures[failure] : text.failures[failure];
	// The one consent that an update URL asks for is the onboarding app's; a connection URL that fails there
	// failed at the consent by hand, which takes other roles too.
	const lacksRole = isUpdate && failure === 'consent refused';
	return {
		status: FAILURE_STATUS[failure],
		language,
		html: renderDocument(language, title, [
			`<h1>${escapeHtml(title)}</h1>`,
			`<p>${escapeHtml(message)}</p>`,
			...(lacksRole ? [renderMissingRole(language)] : [])
		])
	};
}
