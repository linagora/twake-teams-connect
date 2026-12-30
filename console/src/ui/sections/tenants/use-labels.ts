import type {
	ConnectionAskRefusal,
	ConnectionRevocationRefusal,
	TenantIssue
} from '@/application/ports/console-api';
import type { OptionalConsent } from '@/domain/organization';
import {
	findConnectionFailure,
	type BridgeStatus,
	type ConnectionFailure,
	type ConnectionRole,
	type PendingConnection,
	type StayingInTenant,
	type TenantChangeProgress,
	type TenantValueProblem,
	type TodoStep
} from '@/domain/tenants';
import type { StatusTone } from '@/ds/StatusChip/StatusChip';
import type { MessageKey } from '@/ui/i18n/messages';
import { useMessages } from '@/ui/i18n/use-messages';
import { useStepLabels } from '@/ui/i18n/use-step-labels';
import type { StatusLabel } from '@/ui/status-label';

// The words of the Tenants section for what the platform tells in codes: the console says it in its
// own languages, never in the platform's, which are English.

interface StatusWords {
	readonly label: MessageKey;
	readonly description: MessageKey;
	readonly tone: StatusTone;
}

const STATUS_WORDS: Readonly<Record<Exclude<BridgeStatus, 'unknown'>, StatusWords>> = {
	none: {
		label: 'tenants.status.none.label',
		description: 'tenants.status.none.description',
		tone: 'neutral'
	},
	creating: {
		label: 'tenants.status.creating.label',
		description: 'tenants.status.creating.description',
		tone: 'warning'
	},
	'creation failed': {
		label: 'tenants.status.creationFailed.label',
		description: 'tenants.status.creationFailed.description',
		tone: 'error'
	},
	waiting: {
		label: 'tenants.status.waiting.label',
		description: 'tenants.status.waiting.description',
		tone: 'warning'
	},
	starting: {
		label: 'tenants.status.starting.label',
		description: 'tenants.status.starting.description',
		tone: 'warning'
	},
	'start failed': {
		label: 'tenants.status.startFailed.label',
		description: 'tenants.status.startFailed.description',
		tone: 'error'
	},
	running: {
		label: 'tenants.status.running.label',
		description: 'tenants.status.running.description',
		tone: 'success'
	},
	failing: {
		label: 'tenants.status.failing.label',
		description: 'tenants.status.failing.description',
		tone: 'error'
	},
	deleting: {
		label: 'tenants.status.deleting.label',
		description: 'tenants.status.deleting.description',
		tone: 'neutral'
	}
};

const FAILURE_WORDS: Readonly<Record<ConnectionFailure, MessageKey>> = {
	unknown: 'tenants.pending.failure.unknown',
	used: 'tenants.pending.failure.used',
	expired: 'tenants.pending.failure.expired',
	revoked: 'tenants.pending.failure.revoked',
	'step expired': 'tenants.pending.failure.stepExpired',
	'other browser': 'tenants.pending.failure.otherBrowser',
	'bridge unavailable': 'tenants.pending.failure.bridgeUnavailable',
	'home tenant exists': 'tenants.pending.failure.homeTenantExists',
	'consent refused': 'tenants.pending.failure.consentRefused',
	'sign-in refused': 'tenants.pending.failure.signInRefused',
	'other tenant': 'tenants.pending.failure.otherTenant',
	'unusable organization': 'tenants.pending.failure.unusableOrganization',
	'already connected': 'tenants.pending.failure.alreadyConnected',
	'name taken': 'tenants.pending.failure.nameTaken',
	'credentials rejected': 'tenants.pending.failure.credentialsRejected',
	'microsoft unavailable': 'tenants.pending.failure.microsoftUnavailable',
	'not connected': 'tenants.pending.failure.notConnected'
};

const ASK_REFUSAL_WORDS: Readonly<Record<ConnectionAskRefusal, MessageKey>> = {
	invalid: 'tenants.connect.refused.invalid',
	'not found': 'tenants.connect.refused.notFound',
	'agreement required': 'tenants.connect.refused.agreementRequired',
	'not running': 'tenants.connect.refused.notRunning',
	'home tenant exists': 'tenants.connect.refused.homeTenantExists'
};

const REVOCATION_REFUSAL_WORDS: Readonly<Record<ConnectionRevocationRefusal, MessageKey>> = {
	'not found': 'tenants.pending.refused.notFound',
	used: 'tenants.pending.refused.used',
	expired: 'tenants.pending.refused.expired',
	revoked: 'tenants.pending.refused.revoked'
};

const PROBLEM_WORDS: Readonly<Record<TenantValueProblem, MessageKey>> = {
	empty: 'tenants.correct.problem.empty',
	none: 'tenants.correct.problem.none',
	'not a domain': 'tenants.correct.problem.notADomain',
	taken: 'tenants.correct.problem.taken'
};

const PROGRESS_WORDS: Readonly<Record<TenantChangeProgress, MessageKey>> = {
	starting: 'tenants.progress.starting',
	restarting: 'tenants.progress.restarting',
	waiting: 'tenants.progress.waiting'
};

const OPTIONAL_CONSENT_WORDS: Readonly<Record<OptionalConsent, MessageKey>> = {
	files: 'tenants.connected.optionalConsent.files',
	photos: 'tenants.connected.optionalConsent.photos',
	edits: 'tenants.connected.optionalConsent.edits'
};

const TODO_WORDS: Readonly<Record<TodoStep, MessageKey>> = {
	'require assignment': 'tenants.todo.requireAssignment',
	assign: 'tenants.todo.assign',
	invite: 'tenants.todo.invite',
	'assign guests': 'tenants.todo.assignGuests'
};

// Where the bridge stands, in the words of a chip, as the other sections word a state, and a
// sentence that says what it waits for or why it failed.
export interface BridgeStatusWords {
	readonly chip: StatusLabel;
	readonly description: string;
}

export interface TenantsLabels {
	// Where the bridge stands. The step a failure stopped at is worded as the other sections word it.
	readonly status: (
		status: BridgeStatus,
		bridge: { readonly state: string; readonly failedStep: string | null } | null
	) => BridgeStatusWords;
	// What a tenant is in the bridge, as the organization's screen words it.
	readonly role: (role: ConnectionRole) => string;
	// Why the last attempt through a connection URL failed: a reason that this build does not know is
	// told as one it does not word, never in the platform's words.
	readonly failure: (failure: NonNullable<PendingConnection['failure']>) => string;
	readonly askRefusal: (reason: ConnectionAskRefusal) => string;
	readonly revocationRefusal: (reason: ConnectionRevocationRefusal) => string;
	// What is wrong with a value of a correction, by the field it is in.
	readonly problem: (issue: TenantIssue) => string;
	readonly progress: (progress: TenantChangeProgress) => string;
	// What a disconnection leaves in the tenant, and where the guide says how to remove it.
	readonly staying: (staysInTenant: readonly StayingInTenant[]) => string;
	readonly todo: (step: TodoStep) => string;
	readonly step: (step: string) => string;
	// The optional permissions of the app's grant that the tenant's last session found given, or that it
	// found none.
	readonly optionalConsents: (consents: readonly OptionalConsent[]) => string;
}

export function useTenantsLabels(): TenantsLabels {
	const { t } = useMessages();
	const stepLabels = useStepLabels();
	return {
		status: (status, bridge) => {
			if (status === 'unknown') {
				return {
					chip: {
						text: t('tenants.status.unknown.label', { state: bridge?.state ?? '' }),
						tone: 'neutral'
					},
					description: t('tenants.status.unknown.description')
				};
			}
			const words = STATUS_WORDS[status];
			return {
				chip: { text: t(words.label), tone: words.tone },
				description: t(words.description, { step: stepLabels.name(bridge?.failedStep ?? '') })
			};
		},
		role: (role) =>
			t(role === 'home' ? 'organization.tenants.home' : 'organization.tenants.partner'),
		failure: ({ reason }) => {
			const known = findConnectionFailure(reason);
			return t(known === null ? 'tenants.pending.failure.other' : FAILURE_WORDS[known]);
		},
		askRefusal: (reason) => t(ASK_REFUSAL_WORDS[reason]),
		revocationRefusal: (reason) => t(REVOCATION_REFUSAL_WORDS[reason]),
		problem: ({ problem }) => t(PROBLEM_WORDS[problem]),
		progress: (progress) => t(PROGRESS_WORDS[progress]),
		staying: (staysInTenant) =>
			staysInTenant.length === 0
				? ''
				: [
						...staysInTenant.map((staying) =>
							staying.kind === 'app'
								? t('tenants.disconnect.staysApp')
								: t('tenants.disconnect.staysGuests', { count: String(staying.count) })
						),
						t('tenants.disconnect.staysGuide')
					].join(' '),
		todo: (step) => t(TODO_WORDS[step]),
		step: (step) => stepLabels.name(step),
		optionalConsents: (consents) =>
			consents.length === 0
				? t('tenants.connected.optionalConsentsNone')
				: t('tenants.connected.optionalConsents', {
						list: consents.map((consent) => t(OPTIONAL_CONSENT_WORDS[consent])).join(', ')
					})
	};
}
