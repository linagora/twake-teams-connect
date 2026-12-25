import type { OrganizationTenants } from '@/domain/organization';

// What the Tenants section shows and changes of an organization: its bridge's state, the Microsoft
// tenants the bridge holds, and the connection URLs that no tenant admin used yet, as the platform
// tells them at GET /console/api/organizations/{id}/tenants.

// What a tenant is in the bridge: where the organization's own people have their accounts, or where
// the people of a partner do.
export type ConnectionRole = 'home' | 'partner';

// Why an attempt through a connection URL did not connect a tenant, in the platform's own codes,
// which the console words itself in each language: the words of the platform's pages are not its.
export const CONNECTION_FAILURES = [
	'unknown',
	'used',
	'expired',
	'revoked',
	'step expired',
	'other browser',
	'bridge unavailable',
	'home tenant exists',
	'consent refused',
	'sign-in refused',
	'other tenant',
	'unusable organization',
	'already connected',
	'name taken',
	'credentials rejected',
	'microsoft unavailable',
	'not connected'
] as const;
export type ConnectionFailure = (typeof CONNECTION_FAILURES)[number];

// The failure a code names, or null for one that a later platform adds, which this build cannot word.
export function findConnectionFailure(code: string): ConnectionFailure | null {
	return CONNECTION_FAILURES.find((failure) => failure === code) ?? null;
}

// A connection URL that a tenant admin could still use. The URL itself is never in it: the platform
// keeps a hash of its token, so that it is given once, when it is asked for.
export interface PendingConnection {
	readonly id: string;
	readonly role: ConnectionRole;
	readonly createdAt: string;
	readonly expiresAt: string;
	// Why the last attempt through it failed, and when.
	readonly failure: { readonly reason: string; readonly at: string } | null;
}

// A connection URL as it is given, once.
export interface GivenConnection {
	readonly id: string;
	readonly role: ConnectionRole;
	readonly url: string;
	readonly expiresAt: string;
}

export interface TenantsOverview {
	// Null for an organization without a bridge.
	readonly bridge: {
		// The platform's word for where the bridge stands.
		readonly state: string;
		// The step of its creation, or of the change that registers it, that failed last.
		readonly failedStep: string | null;
	} | null;
	readonly tenants: OrganizationTenants;
	readonly connections: readonly PendingConnection[];
	// The LINAGORA app's id, which a partner tenant's script takes as its `-AppId`.
	readonly appId: string;
}

// Where the organization's bridge stands for a person who connects tenants to it. The platform tells
// a bridge that has its home tenant and does not run yet as waiting: it is starting, or its start
// failed at a step.
export type BridgeStatus =
	| 'none'
	| 'creating'
	| 'creation failed'
	| 'waiting'
	| 'starting'
	| 'start failed'
	| 'running'
	| 'failing'
	| 'deleting'
	| 'unknown';

export function computeBridgeStatus(
	overview: Pick<TenantsOverview, 'bridge' | 'tenants'>
): BridgeStatus {
	const { bridge, tenants } = overview;
	if (bridge === null) return 'none';
	switch (bridge.state) {
		case 'creating':
			return bridge.failedStep === null ? 'creating' : 'creation failed';
		case 'waiting for its home tenant':
			if (tenants.home === null) return 'waiting';
			return bridge.failedStep === null ? 'starting' : 'start failed';
		case 'running':
		case 'failing':
		case 'deleting':
			return bridge.state;
		case 'deleted':
			return 'none';
		default:
			return 'unknown';
	}
}

const STATUSES_THAT_TAKE_CONNECTIONS: readonly BridgeStatus[] = [
	'waiting',
	'starting',
	'start failed',
	'running',
	'failing'
];

// Whether the platform gives a connection URL now, which it does at once whatever the bridge does
// meanwhile: a bridge that is being created or deleted gives none.
export function canAskConnection(status: BridgeStatus): boolean {
	return STATUSES_THAT_TAKE_CONNECTIONS.includes(status);
}

// Whether the platform makes a correction or a disconnection now. They wait for the bridge's turn,
// which a bridge that starts holds for minutes, longer than a call of the console waits: they are
// offered once it has started, or when its start failed.
export function canChangeTenants(status: BridgeStatus): boolean {
	return canAskConnection(status) && status !== 'starting';
}

// A bridge has one home tenant: a connection URL for it is for a bridge that has none.
export function canAskHomeConnection(overview: TenantsOverview): boolean {
	return canAskConnection(computeBridgeStatus(overview)) && overview.tenants.home === null;
}

// Whether the screen reads the platform again by itself: a bridge that starts or is being made, and
// a connection URL that its tenant admin may use at any moment.
export function isFollowed(overview: TenantsOverview): boolean {
	const status = computeBridgeStatus(overview);
	return (
		overview.connections.length > 0 ||
		status === 'creating' ||
		status === 'starting' ||
		status === 'deleting'
	);
}

// What is left to do in a tenant once it is connected, in the order of docs/setup-m365.md: the
// accounts that may use the app, and, for a partner tenant, its guest accounts.
export type TodoStep = 'require assignment' | 'assign' | 'invite' | 'assign guests';

export function listTodoSteps(role: ConnectionRole): readonly TodoStep[] {
	return role === 'home'
		? ['require assignment', 'assign']
		: ['require assignment', 'invite', 'assign guests'];
}

// What the bridge does once a change of the tenants is saved: it starts, which takes minutes for
// the home tenant of a bridge that registers; it starts again, which takes seconds; or it waits for
// its home tenant.
export type TenantChangeProgress = 'starting' | 'restarting' | 'waiting';

// What a disconnection leaves in the tenant, in the platform's own words, which the console words in its
// own languages: the LINAGORA app, and the guest accounts that the platform made there, counted.
export type StayingInTenant =
	{ readonly kind: 'app' } | { readonly kind: 'guest accounts'; readonly count: number };

// What the console holds of a disconnection once the platform saved it.
export interface DisconnectedTenant {
	readonly progress: TenantChangeProgress;
	readonly staysInTenant: readonly StayingInTenant[];
}

// What is wrong with a value that a person typed for a tenant, as the platform checks it.
export interface TenantValues {
	readonly name: string;
	// One domain on each line, or separated by commas or spaces.
	readonly emailDomains: string;
}

const TENANT_VALUE_NAMES = [
	'name',
	'emailDomains'
] as const satisfies readonly (keyof TenantValues)[];
export type TenantValueName = (typeof TENANT_VALUE_NAMES)[number];

const TENANT_VALUE_PROBLEMS = ['empty', 'none', 'not a domain', 'taken'] as const;
export type TenantValueProblem = (typeof TENANT_VALUE_PROBLEMS)[number];

// The value a code of the platform names, or null for one that a later platform adds.
export function findTenantValueName(code: unknown): TenantValueName | null {
	return TENANT_VALUE_NAMES.find((name) => name === code) ?? null;
}

export function findTenantValueProblem(code: unknown): TenantValueProblem | null {
	return TENANT_VALUE_PROBLEMS.find((problem) => problem === code) ?? null;
}

const EMAIL_DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

// The domains a person typed, in lowercase and once each: the bridge compares them so.
export function parseEmailDomains(text: string): string[] {
	const domains = text
		.split(/[\s,;]+/)
		.map((domain) => domain.trim().toLowerCase())
		.filter((domain) => domain !== '');
	return [...new Set(domains)];
}

// The values the platform would refuse, so that the console says so where they are typed. The
// platform checks them again, and tells a name that another tenant has.
export function checkTenantValues(
	values: TenantValues
): Partial<Record<TenantValueName, TenantValueProblem>> {
	const problems: Partial<Record<TenantValueName, TenantValueProblem>> = {};
	if (values.name.trim() === '') problems.name = 'empty';
	const domains = parseEmailDomains(values.emailDomains);
	if (domains.length === 0) problems.emailDomains = 'none';
	else if (domains.some((domain) => !EMAIL_DOMAIN.test(domain)))
		problems.emailDomains = 'not a domain';
	return problems;
}

export function trimTenantValues(values: TenantValues): { name: string; emailDomains: string[] } {
	return { name: values.name.trim(), emailDomains: parseEmailDomains(values.emailDomains) };
}

// The domains of a tenant as a person edits them: one on each line.
export function formatEmailDomains(domains: readonly string[]): string {
	return domains.join('\n');
}
