// The server name of a Matrix user id, after the first colon, or null for what is not one.
export function findServerName(userId: string): string | null {
	const colon = userId.indexOf(':');
	return userId.startsWith('@') && colon > 1 ? userId.slice(colon + 1) : null;
}
