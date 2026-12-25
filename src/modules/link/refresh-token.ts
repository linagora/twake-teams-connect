import type { Sealed, SecretBox } from '../../infra/crypto.js';
import type { LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { AdapterResult, RefreshedAccess, TeamsAdapter } from '../../product/port.js';
import { reportBridgeCredentialsRejected } from './bridge-credentials.js';
import type { links } from './schema.js';

// Whose refresh token it is: a sealed one opens only for the same Matrix account and tenant.
export interface TokenOwner {
	readonly matrixUserId: string;
	readonly tenantId: string;
}

// What refreshing a link's access needs: its account, and its sealed refresh token.
export interface LinkCredentials extends TokenOwner {
	readonly teamsUserId: string;
	readonly refreshToken: Sealed;
}

export interface AccessRefreshDeps {
	readonly adapter: TeamsAdapter;
	readonly secretBox: SecretBox;
	readonly logger: Logger;
}

export function sealRefreshToken(
	secretBox: SecretBox,
	owner: TokenOwner,
	refreshToken: string
): Sealed {
	return secretBox.seal(refreshToken, makeRefreshTokenContext(owner));
}

export function openRefreshToken(
	secretBox: SecretBox,
	owner: TokenOwner,
	sealed: Sealed
): string | null {
	return secretBox.open(sealed, makeRefreshTokenContext(owner));
}

export function getLinkCredentials(link: typeof links.$inferSelect): LinkCredentials {
	return {
		matrixUserId: link.matrixUserId,
		tenantId: link.tenantId,
		teamsUserId: link.teamsUserId,
		refreshToken: { ciphertext: link.refreshToken, keyId: link.keyId }
	};
}

// Which access of a link: the one to its chats, the one to the files their messages attach, the one
// to the Teams users' profile photos, or the one to edit and delete its account's messages, the last
// three of which a refresh asks for apart (decisions, 2026-12-12, 2026-12-14 and 2026-12-25).
export type AccessKind = 'chats' | 'files' | 'photos' | 'edits';

// The TeamsAdapter operation that refreshes each access, which names it in the metrics too.
export const ACCESS_REFRESHES = {
	chats: 'refreshAccess',
	files: 'refreshFileAccess',
	photos: 'refreshPhotoAccess',
	edits: 'refreshEditAccess'
} as const satisfies Record<AccessKind, keyof TeamsAdapter>;

// A new access token for the link. Entra replaces the refresh token on every use: the caller
// stores the new one before the access token serves, unless the link has ended. Every refresh
// comes here, so that a rejection of the bridge's own credentials raises its alert whichever
// worker met it.
export async function fetchFreshAccess(
	deps: AccessRefreshDeps,
	credentials: LinkCredentials,
	ids: LogIds,
	kind: AccessKind = 'chats'
): Promise<AdapterResult<RefreshedAccess>> {
	const refreshToken = openRefreshToken(deps.secretBox, credentials, credentials.refreshToken);
	if (refreshToken === null) {
		deps.logger.error(ids, 'refresh token unreadable');
		return { ok: false, failure: 'REFUSED' };
	}
	const link = { tenantId: credentials.tenantId, teamsUserId: credentials.teamsUserId };
	const refreshed = await deps.adapter[ACCESS_REFRESHES[kind]](link, refreshToken);
	if (!refreshed.ok && refreshed.failure === 'CREDENTIALS_REJECTED') {
		reportBridgeCredentialsRejected(deps.logger, ids);
	}
	return refreshed;
}

function makeRefreshTokenContext(owner: TokenOwner): string {
	return `refresh-token:${owner.matrixUserId}:${owner.tenantId}`;
}
