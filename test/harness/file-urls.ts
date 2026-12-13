import { randomBytes } from 'node:crypto';

import type { TestMatrixUser } from './matrix-user.js';
import { saveFileUrlRecord } from './postgres.js';
import type { Stack } from './stack.js';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1_000;

// A file a user uploads to the homeserver.
export interface UploadedFile {
	readonly bytes: Uint8Array;
	readonly contentType: string;
	readonly fileName: string;
}

// A file URL stored for a file the user uploads, unexpired, as if the bridge made it for an event;
// its secret. Its secret is a canary: logs never hold it.
export async function saveStoredFileUrl(
	stack: Stack,
	uploader: TestMatrixUser,
	file: UploadedFile
): Promise<string> {
	const secret = stack.logGuard.makeCanary();
	await saveFileUrlRecord(stack.databaseUrl, {
		secret,
		eventId: `$${randomBytes(16).toString('base64url')}`,
		roomId: `!${randomBytes(9).toString('base64url')}:localhost`,
		contentUri: await uploader.uploadMedia(file.bytes, file.contentType, file.fileName),
		expiresAt: new Date(Date.now() + SEVEN_DAYS_MS)
	});
	return secret;
}
