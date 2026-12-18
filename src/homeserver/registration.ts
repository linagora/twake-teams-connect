import type { DoublePuppetSettings, RegistrationSettings } from '../config.js';
import { makeRandomToken } from '../infra/crypto.js';

export interface UserNamespace {
	readonly exclusive: boolean;
	readonly regex: string;
}

// The main registration: it owns the bridge bot and the ghosts, receives the transactions, and is
// not rate limited.
export interface Registration {
	readonly id: string;
	readonly url: string;
	readonly as_token: string;
	readonly hs_token: string;
	readonly sender_localpart: string;
	readonly rate_limited: boolean;
	readonly namespaces: {
		readonly users: UserNamespace[];
		readonly aliases: [];
		readonly rooms: [];
	};
}

export function makeRegistration(settings: RegistrationSettings): Registration {
	const server = escapeRegex(settings.homeserverName);
	return {
		id: settings.appserviceId,
		url: settings.appserviceUrl,
		as_token: settings.asToken,
		hs_token: settings.hsToken,
		sender_localpart: settings.botLocalpart,
		rate_limited: false,
		namespaces: {
			users: [
				{ exclusive: true, regex: `@${escapeRegex(settings.botLocalpart)}:${server}` },
				{ exclusive: true, regex: `@${escapeRegex(settings.ghostLocalpartPrefix)}.*:${server}` }
			],
			aliases: [],
			rooms: []
		}
	};
}

// The double-puppeting registration has no URL: the homeserver sends it no transaction.
export type DoublePuppetRegistration = Omit<Registration, 'url'> & { readonly url: null };

// Lets the bridge act with its token as each internal user on the allowlist. Their accounts are
// their own, so the namespace is not exclusive. Synapse requires an hs_token, which it would send
// only to a URL: a random one serves, and nobody keeps it. The id and the sender differ from the
// main registration's, as Synapse requires of the id.
export function makeDoublePuppetRegistration(
	settings: DoublePuppetSettings
): DoublePuppetRegistration {
	return makeDoublePuppetRegistrationFor(
		settings,
		settings.allowlist.map((entry) => escapeRegex(entry.matrixUserId)),
		makeRandomToken()
	);
}

// What a double-puppeting registration that covers every account of a server is made from. Its
// hs_token is given, so that rendering it again gives the same registration.
export type OrganizationDoublePuppetSettings = Pick<
	DoublePuppetSettings,
	'appserviceId' | 'botLocalpart' | 'doublePuppetToken'
> & { readonly homeserverName: string; readonly hsToken: string };

// On the platform, the double-puppeting registration covers every account of the organization's
// server, written once when the bridge is created, so that no change of the allowlist renders it
// again nor restarts the organization's homeserver (decisions, 2026-12-17). The bridge still acts
// in an internal user's name for a linked internal user alone.
export function makeOrganizationDoublePuppetRegistration(
	settings: OrganizationDoublePuppetSettings
): DoublePuppetRegistration {
	return makeDoublePuppetRegistrationFor(
		settings,
		[`@.*:${escapeRegex(settings.homeserverName)}`],
		settings.hsToken
	);
}

function makeDoublePuppetRegistrationFor(
	settings: Pick<DoublePuppetSettings, 'appserviceId' | 'botLocalpart' | 'doublePuppetToken'>,
	userRegexes: readonly string[],
	hsToken: string
): DoublePuppetRegistration {
	return {
		id: `${settings.appserviceId}-double-puppet`,
		url: null,
		as_token: settings.doublePuppetToken,
		hs_token: hsToken,
		sender_localpart: `${settings.botLocalpart}-double-puppet`,
		rate_limited: false,
		namespaces: {
			users: userRegexes.map((regex) => ({ exclusive: false, regex })),
			aliases: [],
			rooms: []
		}
	};
}

// Every string is written as a JSON string, which YAML reads as a double-quoted scalar.
export function renderRegistrationYaml(
	registration: Registration | DoublePuppetRegistration
): string {
	const quote = (value: string): string => JSON.stringify(value);
	const users = registration.namespaces.users.flatMap((namespace) => [
		`    - exclusive: ${namespace.exclusive}`,
		`      regex: ${quote(namespace.regex)}`
	]);
	return [
		`id: ${quote(registration.id)}`,
		`url: ${registration.url === null ? 'null' : quote(registration.url)}`,
		`as_token: ${quote(registration.as_token)}`,
		`hs_token: ${quote(registration.hs_token)}`,
		`sender_localpart: ${quote(registration.sender_localpart)}`,
		`rate_limited: ${registration.rate_limited}`,
		'namespaces:',
		// An empty allowlist leaves no user: Synapse reads a key without a value as null, not a list.
		...(users.length === 0 ? ['  users: []'] : ['  users:', ...users]),
		'  aliases: []',
		'  rooms: []',
		''
	].join('\n');
}

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
