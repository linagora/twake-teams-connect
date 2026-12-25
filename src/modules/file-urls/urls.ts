import { and, eq } from 'drizzle-orm';

import { CATALOGUES } from '../../i18n/catalogue.js';
import { FORMATS } from '../../i18n/formats.js';
import type { Language } from '../../i18n/languages.js';
import { hashToken, makeRandomToken } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { makeUrlUnder } from '../../infra/url.js';
import { fileUrls } from './schema.js';

export interface FileUrlSettings {
	readonly publicUrl: string;
	readonly lifetimeMs: number;
}

// What a file URL serves: the content an event of a portal room names.
export interface FileToServe {
	readonly eventId: string;
	readonly roomId: string;
	readonly contentUri: string;
}

export interface SavedFileUrl {
	readonly id: string;
	readonly url: string;
	readonly expiresAt: Date;
}

// Saves the event's file URL with a new secret, which replaces any an earlier attempt of its send
// saved: that attempt reached no one, since a send goes again only when Teams made no message of it.
// The URL lies under the bridge's public address, and the store keeps a hash of its secret only.
export async function saveFileUrl(
	database: DatabaseHandle,
	settings: FileUrlSettings,
	file: FileToServe
): Promise<SavedFileUrl> {
	const secret = makeRandomToken();
	const stored = {
		secretHash: hashToken(secret),
		roomId: file.roomId,
		contentUri: file.contentUri,
		expiresAt: new Date(Date.now() + settings.lifetimeMs)
	};
	const [saved] = await database.db
		.insert(fileUrls)
		.values({ eventId: file.eventId, ...stored })
		.onConflictDoUpdate({ target: fileUrls.eventId, set: stored })
		.returning({ id: fileUrls.id });
	if (saved === undefined) throw new Error('The file URL was not saved');
	const url = makeUrlUnder(settings.publicUrl, `files/${secret}`).href;
	return { id: saved.id, url, expiresAt: stored.expiresAt };
}

export async function deleteFileUrl(database: DatabaseHandle, id: string): Promise<void> {
	await database.db.delete(fileUrls).where(eq(fileUrls.id, id));
}

// Ends the file URL of the event of the room, which then answers as an unknown one; its id, or null
// when the event had none. The transactions endpoint ends it when the event's redaction reaches it,
// but leaves out those the bridge makes in an internal user's name (#428).
export async function endFileUrlOfEvent(
	database: DatabaseHandle,
	roomId: string,
	eventId: string
): Promise<string | null> {
	const [ended] = await database.db
		.delete(fileUrls)
		.where(and(eq(fileUrls.eventId, eventId), eq(fileUrls.roomId, roomId)))
		.returning({ id: fileUrls.id });
	return ended?.id ?? null;
}

// The file details: what the Teams message says of a file after its name, its size, when the event
// gives one, and the day its URL expires, in the language the Teams users of the chat read, which
// is the bridge's.
export function describeFileDetails(
	size: number | null,
	expiresAt: Date,
	language: Language
): string {
	return CATALOGUES[language].fileUrl.fileDetails(size, expiresAt, FORMATS[language]);
}
