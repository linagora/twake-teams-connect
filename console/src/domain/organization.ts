// What the chat control plane deploys for an organization, as the platform's console API tells it.
export interface Deployment {
	// The control plane's own word for how the deployment stands, which a later control plane may
	// add to: null when it gives none.
	readonly status: string | null;
	readonly step: string | null;
	readonly suspended: boolean;
}

// An organization's bridge, as the platform runs it.
export interface Bridge {
	readonly id: string;
	readonly serverName: string;
	readonly homeserverUrl: string;
	readonly twakeChatUrl: string;
	// The platform's word for where the bridge stands.
	readonly state: string;
	// The step of its creation, or of the change that registers it, that failed last, until it passes.
	readonly failedStep: string | null;
	readonly exitsInRow: number;
	// Its links, or null while no process of the bridge answers.
	readonly links: number | null;
}

// The three values a bridge is created with, which the console proposes and its person corrects.
export interface BridgeValues {
	readonly serverName: string;
	readonly homeserverUrl: string;
	readonly twakeChatUrl: string;
}

// An organization of the control plane's list, with its bridge if it has one. An organization that
// the control plane no longer deploys but whose bridge remains has no domain and no deployment.
export interface Organization {
	readonly id: string;
	readonly domain: string | null;
	readonly deployment: Deployment | null;
	readonly bridge: Bridge | null;
	// What a creation of its bridge is proposed with, null when it has nothing to create.
	readonly proposal: BridgeValues | null;
}

// The states of a bridge the console words itself, which the platform tells in its own words.
export const BRIDGE_STATES = [
	'creating',
	'waiting for its home tenant',
	'running',
	'failing',
	'deleting',
	'deleted'
] as const;
export type BridgeState = (typeof BRIDGE_STATES)[number];

// The states of a deployment the console words itself, which the control plane tells in its own.
export const DEPLOYMENT_STATUSES = [
	'queued',
	'provisioning',
	'deploying',
	'verifying',
	'succeeded',
	'updating',
	'failed',
	'deleting',
	'deleted'
] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];

export function findBridgeState(bridge: Pick<Bridge, 'state'>): BridgeState | null {
	return BRIDGE_STATES.find((state) => state === bridge.state) ?? null;
}

export function findDeploymentStatus(deployment: Deployment): DeploymentStatus | null {
	return DEPLOYMENT_STATUSES.find((status) => status === deployment.status) ?? null;
}

// An organization whose trouble a platform admin sees first: a bridge that keeps exiting or stopped
// at a step, or a deployment that failed.
export function isInTrouble(organization: Organization): boolean {
	const { bridge, deployment } = organization;
	return (
		bridge?.state === 'failing' ||
		(bridge !== null && bridge.failedStep !== null) ||
		deployment?.status === 'failed'
	);
}

// What a bridge's links come to, for a person who reads the list: the platform counts them through
// the bridge's process, and gives no count when no process answers.
export type BridgeLinks =
	| { readonly kind: 'counted'; readonly count: number }
	| { readonly kind: 'none' }
	| { readonly kind: 'unknown' };

// Without a count, the bridge's state says why. A bridge that is creating, or waits for its home
// tenant, is not one the platform runs: its process is only starting, or is stopped, and it has no
// link to count, whether it never ran or lost its home tenant, which ends every link before the
// bridge stops. Any other bridge is one whose process the platform expects to answer, so that its
// links are unknown, as are those of a state this console does not word.
export function computeBridgeLinks(bridge: Pick<Bridge, 'state' | 'links'>): BridgeLinks {
	if (bridge.links !== null) return { kind: 'counted', count: bridge.links };
	switch (findBridgeState(bridge)) {
		case 'creating':
		case 'waiting for its home tenant':
			return { kind: 'none' };
		default:
			return { kind: 'unknown' };
	}
}

// What an organization is called: its domain, or, where the control plane lists none, its bridge's
// server name or its id.
export function computeOrganizationName(organization: Organization): string {
	return organization.domain ?? organization.bridge?.serverName ?? organization.id;
}

// The organizations in trouble first, each group in the order it came in.
export function sortByTrouble(organizations: readonly Organization[]): Organization[] {
	return [
		...organizations.filter(isInTrouble),
		...organizations.filter((organization) => !isInTrouble(organization))
	];
}

// Whether a creation can be asked for the organization, which is when the platform proposes values.
export function isBridgeCreatable(organization: Organization): boolean {
	return organization.proposal !== null;
}

// A bridge whose creation did not end is asked again; an organization without one, asked.
export function isCreationResumed(organization: Organization): boolean {
	return organization.bridge !== null && isBridgeCreatable(organization);
}

export type BridgeValueName = keyof BridgeValues;

// What is wrong with a value the platform admin typed, as the platform checks it.
export type BridgeValueProblem = 'server name' | 'address';

const SERVER_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$/i;
const MAX_SERVER_NAME_LENGTH = 255;

function isHttpAddress(text: string): boolean {
	if (!URL.canParse(text)) return false;
	const { protocol } = new URL(text);
	return protocol === 'http:' || protocol === 'https:';
}

// The values the platform would refuse, so that the console says so where they are typed. The
// platform checks them again.
export function checkBridgeValues(
	values: BridgeValues
): Partial<Record<BridgeValueName, BridgeValueProblem>> {
	const problems: Partial<Record<BridgeValueName, BridgeValueProblem>> = {};
	const serverName = values.serverName.trim();
	if (serverName.length > MAX_SERVER_NAME_LENGTH || !SERVER_NAME.test(serverName)) {
		problems.serverName = 'server name';
	}
	if (!isHttpAddress(values.homeserverUrl.trim())) problems.homeserverUrl = 'address';
	if (!isHttpAddress(values.twakeChatUrl.trim())) problems.twakeChatUrl = 'address';
	return problems;
}

export function trimBridgeValues(values: BridgeValues): BridgeValues {
	return {
		serverName: values.serverName.trim(),
		homeserverUrl: values.homeserverUrl.trim(),
		twakeChatUrl: values.twakeChatUrl.trim()
	};
}

// What an organization's own admin sees of it, read-only: its bridge's state, its tenants and its
// admins, as the platform tells them at GET /console/api/organizations/{id}.

// The optional permissions that a tenant admin gives the LINAGORA app by ticking a box on the page of a
// connection URL or of an update URL, in the platform's own words: the console words each in its own
// languages.
export const OPTIONAL_CONSENTS = ['files', 'photos', 'edits'] as const;
export type OptionalConsent = (typeof OPTIONAL_CONSENTS)[number];

// The permission a word names, or null for one that a later platform adds, which this build cannot word.
export function findOptionalConsent(word: string): OptionalConsent | null {
	return OPTIONAL_CONSENTS.find((consent) => consent === word) ?? null;
}

export interface Tenant {
	readonly id: string;
	readonly name: string;
	readonly emailDomains: readonly string[];
	// The optional permissions that the grant held when the last session of the tenant read it, which the
	// platform tells only for a tenant that a session set up: absent for any other.
	readonly optionalConsents?: readonly OptionalConsent[];
}

// The tenants a bridge holds: none for a bridge that waits for its home tenant, and the partner
// tenants it has so far.
export interface OrganizationTenants {
	readonly home: Tenant | null;
	readonly partners: readonly Tenant[];
}

export type AdminRole = 'owner' | 'admin';
export type AdminStatus = 'active' | 'disabled';

// A person whom Twake Workplace's directory lists as owner or admin of the organization.
export interface OrganizationAdmin {
	readonly uid: string;
	readonly displayName: string;
	readonly mail: string | null;
	readonly role: AdminRole;
	readonly status: AdminStatus;
}

// What the directory says of the organization's admins, or why it says nothing: it does not answer,
// does not know the organization, or the platform has none set up. The rest of the screen is shown
// all the same.
export const ADMINS_WITHOUT_LIST = ['unavailable', 'unknown', 'unconfigured'] as const;
export type AdminsWithoutList = (typeof ADMINS_WITHOUT_LIST)[number];
export type OrganizationAdmins =
	| { readonly state: 'listed'; readonly admins: readonly OrganizationAdmin[] }
	| { readonly state: AdminsWithoutList };

export interface OrganizationOverview {
	readonly id: string;
	// What the directory says of the organization, which only an organization admin's own carry.
	readonly name: string | null;
	readonly domain: string | null;
	// Null for an organization without a bridge.
	readonly bridge: Pick<Bridge, 'state'> | null;
	readonly tenants: OrganizationTenants;
	readonly admins: OrganizationAdmins;
}

// What the organization is called in a title: its name, else its domain, else its id.
export function computeOrganizationTitle(
	organization: Pick<OrganizationOverview, 'id' | 'name' | 'domain'>
): string {
	return organization.name ?? organization.domain ?? organization.id;
}

// The owner first, then the admins by name, as a person reads them.
export function sortAdmins(
	admins: readonly OrganizationAdmin[],
	compareNames: (a: string, b: string) => number
): readonly OrganizationAdmin[] {
	return admins.toSorted(
		(a, b) =>
			Number(b.role === 'owner') - Number(a.role === 'owner') ||
			compareNames(a.displayName, b.displayName)
	);
}

// An organization's id is a Kubernetes name of at most 40 characters, as the platform checks it.
const ORGANIZATION_ID = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const MAX_ORGANIZATION_ID_LENGTH = 40;

export function isOrganizationId(text: string): boolean {
	return text.length <= MAX_ORGANIZATION_ID_LENGTH && ORGANIZATION_ID.test(text);
}
