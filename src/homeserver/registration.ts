import type { RegistrationSettings } from '../config.js';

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

// Every string is written as a JSON string, which YAML reads as a double-quoted scalar.
export function renderRegistrationYaml(registration: Registration): string {
	const quote = (value: string): string => JSON.stringify(value);
	const users = registration.namespaces.users.flatMap((namespace) => [
		`    - exclusive: ${namespace.exclusive}`,
		`      regex: ${quote(namespace.regex)}`
	]);
	return [
		`id: ${quote(registration.id)}`,
		`url: ${quote(registration.url)}`,
		`as_token: ${quote(registration.as_token)}`,
		`hs_token: ${quote(registration.hs_token)}`,
		`sender_localpart: ${quote(registration.sender_localpart)}`,
		`rate_limited: ${registration.rate_limited}`,
		'namespaces:',
		'  users:',
		...users,
		'  aliases: []',
		'  rooms: []',
		''
	].join('\n');
}

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
