import type { DirectoryUser } from './ldap-rest.js';

// How a person of the directory is named on their organization's homeserver, in one place, which the
// console's allowlist builds its entries and reads them back with.
//
// A person's Matrix account is made by Twake Chat when they first sign in, and its Synapse names its
// localpart from the single sign-on's subject, which is the person's address: the part before the
// `@`, in lowercase (`localpart_template` of the chat control plane's Synapse values, and the
// development SSO's `sub`, read 2026-12-20). That is the directory's uid when the address is
// `<uid>@<domain>`, which ldap-rest's `createB2BUser` says in a comment and does not check, and it is
// the uid alone for a person who has no address. The run on the development platform is to check the
// two against a real account (docs/decisions.md): until then, an entry that names either is read as
// the person's, and a new one is built on the address.
//
// Synapse's escaping of the characters a localpart may not hold, which a corporate address rarely
// has, is not reproduced.

// The part of an address before its `@`, in lowercase, or null for no address.
function findAddressLocalpart(mail: string | null): string | null {
	const at = mail?.lastIndexOf('@') ?? -1;
	return mail !== null && at > 0 ? mail.slice(0, at).toLowerCase() : null;
}

// The localparts a person's account may have, the likeliest first, each once.
export function listMatrixLocalparts(person: Pick<DirectoryUser, 'uid' | 'mail'>): string[] {
	const fromAddress = findAddressLocalpart(person.mail);
	return [...new Set([...(fromAddress === null ? [] : [fromAddress]), person.uid.toLowerCase()])];
}

// The Matrix accounts the person may have on the organization's server, the likeliest first.
export function listMatrixUserIds(
	person: Pick<DirectoryUser, 'uid' | 'mail'>,
	serverName: string
): string[] {
	return listMatrixLocalparts(person).map((localpart) => `@${localpart}:${serverName}`);
}

// The Matrix account a new entry names for the person, on the organization's server.
export function deriveMatrixUserId(
	person: Pick<DirectoryUser, 'uid' | 'mail'>,
	serverName: string
): string {
	const localpart = findAddressLocalpart(person.mail) ?? person.uid.toLowerCase();
	return `@${localpart}:${serverName}`;
}

// The localpart of a Matrix user id, in lowercase, or null for a text that is not one.
export function findMatrixLocalpart(matrixUserId: string): string | null {
	const colon = matrixUserId.indexOf(':');
	return matrixUserId.startsWith('@') && colon > 1
		? matrixUserId.slice(1, colon).toLowerCase()
		: null;
}
