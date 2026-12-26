import { and, eq, gt } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway,
	type MediaStream
} from '../../homeserver/gateway.js';
import { hashToken } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { reportError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { Metrics } from '../../infra/metrics.js';
import { readLanguage, sendPage } from '../../infra/pages.js';
import { describeFileUnavailable, describeNoFile } from './pages.js';
import { fileUrls } from './schema.js';

export interface FileUrlRoutesDeps {
	readonly database: DatabaseHandle;
	readonly gateway: Pick<HomeserverGateway, 'openMedia'>;
	readonly logger: Logger;
	readonly metrics: Pick<Metrics, 'fileUrlOpenings'>;
	readonly enabled: boolean;
}

// A file URL found by its secret: its id, which names it in the logs, the event and the room it
// was made for, and the content it serves.
interface FoundFileUrl {
	readonly id: string;
	readonly eventId: string;
	readonly roomId: string;
	readonly contentUri: string;
}

// The types a browser shows rather than downloads: a PDF, and the images Teams shows too.
const SHOWN_TYPES = new Set([
	'application/pdf',
	'image/png',
	'image/jpeg',
	'image/gif',
	'image/webp'
]);

// What every answer under /files holds, a file or a page: the browser guesses no other type and
// runs nothing the answer holds, while a PDF and an image still show (Chrome, 2026-12-12:
// docs/research/2026-12-12-file-url-headers.md); no cache keeps it, and no referrer carries the
// URL's secret on. A page goes with the policy of every page instead of this one (sendPage), since it
// holds its own stylesheet and shows no file.
const SAFETY_HEADERS = {
	'x-content-type-options': 'nosniff',
	'content-security-policy':
		"sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
	'cache-control': 'no-store',
	'referrer-policy': 'no-referrer'
};

// A file URL opens for whoever has it, without a sign-in, until it expires or its event is
// deleted, and streams its file from the homeserver at each opening (ADR 0008). A media the
// homeserver no longer has answers as an unknown URL, and a homeserver that fails gets a page that
// asks to retry. Its log lines name it by its id, never by its secret, which the request's URL
// holds: Fastify logs no request. Any other address under /files, such as one with a trailing
// slash, gets the page of a URL that serves nothing, rather than Fastify's answer, which repeats
// the address, a secret included; so does every file URL while the bridge admin turned them off,
// those made before included.
export function registerFileUrlRoutes(app: FastifyInstance, deps: FileUrlRoutesDeps): void {
	const answerNoFile = async (
		request: FastifyRequest,
		reply: FastifyReply
	): Promise<FastifyReply> => sendNoFile(deps, request, reply.headers(SAFETY_HEADERS));
	app.get('/files', answerNoFile);
	app.get('/files/*', answerNoFile);
	if (!deps.enabled) return;
	app.get<{ Params: { secret: string } }>('/files/:secret', async (request, reply) => {
		reply.headers(SAFETY_HEADERS);
		try {
			const found = await fetchFileUrl(deps.database, request.params.secret);
			if (found === null) return await sendNoFile(deps, request, reply);
			const ids = { fileUrlId: found.id, eventId: found.eventId, roomId: found.roomId };
			const opened = await deps.gateway.openMedia(found.contentUri);
			// A media the homeserver no longer has, which it answers with a 404 once purged, ends the
			// file. Any other failure asks the reader to retry, and its count tells the admin: a
			// refusal may come from the bridge's own setup, and a page saying the file is gone would
			// hide it.
			if (!opened.ok && isMediaGone(opened.failure)) {
				deps.logger.info(makeFailureIds(opened.failure, ids), 'file URL media gone');
				return await sendNoFile(deps, request, reply);
			}
			if (!opened.ok) {
				const failureIds = makeFailureIds(opened.failure, { ...ids, outcome: 'unavailable' });
				deps.logger.warn(failureIds, 'file URL opened');
				return await sendUnavailable(deps, request, reply);
			}
			deps.logger.info({ ...ids, outcome: 'served' }, 'file URL opened');
			deps.metrics.fileUrlOpenings.inc({ outcome: 'served' });
			return await sendFile(reply, opened.value);
		} catch (error: unknown) {
			reportError(deps.logger, error, { requestId: request.id }, 'file URL failed');
			return sendUnavailable(deps, request, reply);
		}
	});
}

// The file URL a secret opens, while it has not expired.
async function fetchFileUrl(
	database: DatabaseHandle,
	secret: string
): Promise<FoundFileUrl | null> {
	const [found] = await database.db
		.select({
			id: fileUrls.id,
			eventId: fileUrls.eventId,
			roomId: fileUrls.roomId,
			contentUri: fileUrls.contentUri
		})
		.from(fileUrls)
		.where(and(eq(fileUrls.secretHash, hashToken(secret)), gt(fileUrls.expiresAt, new Date())))
		.limit(1);
	return found ?? null;
}

async function sendNoFile(
	deps: FileUrlRoutesDeps,
	request: FastifyRequest,
	reply: FastifyReply
): Promise<FastifyReply> {
	deps.logger.info({ requestId: request.id, outcome: 'not found' }, 'file URL opened');
	deps.metrics.fileUrlOpenings.inc({ outcome: 'not_found' });
	return sendPage(reply, describeNoFile(readLanguage(request)));
}

async function sendUnavailable(
	deps: FileUrlRoutesDeps,
	request: FastifyRequest,
	reply: FastifyReply
): Promise<FastifyReply> {
	deps.metrics.fileUrlOpenings.inc({ outcome: 'unavailable' });
	return sendPage(reply, describeFileUnavailable(readLanguage(request)));
}

function isMediaGone(failure: HomeserverFailure): boolean {
	return failure.status === 404 || failure.status === 410;
}

// The file goes as the homeserver gives it, its name included, shown or downloaded by its type.
async function sendFile(reply: FastifyReply, media: MediaStream): Promise<FastifyReply> {
	const [mediaType = ''] = media.contentType.split(';');
	const disposition = SHOWN_TYPES.has(mediaType.trim().toLowerCase()) ? 'inline' : 'attachment';
	const length = media.contentLength === null ? {} : { 'content-length': media.contentLength };
	return reply
		.code(200)
		.headers({
			...length,
			'content-type': media.contentType,
			'content-disposition': `${disposition}${media.dispositionParameters}`
		})
		.send(media.body);
}
