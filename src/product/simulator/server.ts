import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { escapeHtml } from '../../infra/html.js';
import { makeServer } from '../../infra/http.js';
import { getQuotedMessageIds } from '../graph/protocol.js';
import { CAPABILITIES, CHAT_TYPES, LIFECYCLE_EVENTS, type MessageBody } from '../port.js';
import {
	MAX_QUOTED_MESSAGES,
	type AttachedFile,
	type PastedImage,
	type PostedMessage,
	type SimulatedChats,
	type SimulatedMessage
} from './chats.js';
import type { SimulatedGraph, SimulatedSubscription } from './graph.js';
import { makeInputHtml, readQuery, sendHtml } from './html.js';
import {
	CALLING_OPERATIONS,
	ENTRA_ROLES,
	SETUP_CALLS,
	type SimulatedMicrosoft
} from './microsoft.js';
import { registerTenantConnectionRoutes } from './tenant-connection.js';

// The most cards a test message attaches, which tests need few of.
const MAX_CARDS = 5;

// The most images and files a test message holds. A Teams client sends fewer, ten files at most, but
// the bridge's bounds are tested with a message that holds far more than it reads.
const MAX_ATTACHMENTS = 1_000;

const newUser = z.object({
	email: z.email(),
	type: z.enum(['Member', 'Guest']),
	displayName: z.string().min(1).max(256).optional(),
	lacks: z.array(z.enum(CAPABILITIES)).default([]),
	isAdmin: z.boolean().default(false),
	// The Entra roles of the account, where a test names them: an admin that names none is a Cloud
	// Application Administrator.
	roles: z.array(z.enum(ENTRA_ROLES)).optional(),
	// A guest account whose invitation is pending, which its person's sign-in accepts.
	invitationPending: z.boolean().default(false)
});
const newRoles = z.object({ roles: z.array(z.enum(ENTRA_ROLES)) });
// A chat, or a message, a test dates days back, as one its members wrote in before it links them.
const sentAt = z.iso.datetime().transform((value) => new Date(value));
const newChat = z.object({
	chatType: z.enum(CHAT_TYPES),
	members: z.array(z.string().min(1)).min(2),
	topic: z.string().min(1).nullable().default(null),
	createdAt: sentAt.nullable().default(null)
});
// An image pasted in a message: its bytes in base64, and the size the message shows it at.
const pastedImage = z.object({
	id: z
		.string()
		.regex(/^[\w-]{16,}$/)
		.nullable()
		.default(null),
	contentType: z.string().min(1),
	base64: z.base64(),
	width: z.number().int().positive().nullable().default(null),
	height: z.number().int().positive().nullable().default(null),
	readable: z.boolean().default(true)
});
// A file attached to a message: its name, its media type and its bytes in base64, and who made it
// and opens it when it stands elsewhere than in its sender's OneDrive.
const attachedFile = z.object({
	name: z.string().min(1).max(255),
	contentType: z.string().min(1),
	base64: z.base64(),
	elsewhere: z
		.object({
			creatorId: z.string().min(1).nullable(),
			readerIds: z.array(z.string().min(1))
		})
		.nullable()
		.default(null)
});
const messageContent = z.object({
	content: z.string(),
	images: z.array(pastedImage).max(MAX_ATTACHMENTS).default([]),
	files: z.array(attachedFile).max(MAX_ATTACHMENTS).default([])
});
const newMessage = messageContent
	.extend({
		from: z.string().min(1),
		quotedMessageIds: z.array(z.string().min(1)).max(MAX_QUOTED_MESSAGES).default([]),
		cards: z.number().int().min(0).max(MAX_CARDS).default(0),
		createdAt: sentAt.nullable().default(null)
	})
	.refine(
		({ content, images, files, cards }) =>
			content !== '' || images.length > 0 || files.length > 0 || cards > 0
	);
const consent = z.object({ granted: z.boolean() });
const teamsLicence = z.object({ licensed: z.boolean() });
const accountAddress = z.object({ email: z.email() });
const profilePhoto = z.object({ contentType: z.string().min(1), base64: z.base64() });

type PastedImageInput = z.infer<typeof pastedImage>;

function toPastedImages(images: readonly PastedImageInput[]): PastedImage[] {
	return images.map(({ base64, readable, ...image }) => ({
		...image,
		bytes: Buffer.from(base64, 'base64'),
		isReadable: readable
	}));
}

function toAttachedFiles(files: readonly z.infer<typeof attachedFile>[]): AttachedFile[] {
	return files.map(({ base64, ...file }) => ({ ...file, bytes: Buffer.from(base64, 'base64') }));
}
const systemEvent = z.object({ eventDetail: z.string().min(1) });
const memberChange = z.object({
	added: z.array(z.string().min(1)).default([]),
	removed: z.array(z.string().min(1)).default([])
});
// A topic, or null to take it away.
const topicChange = z.object({ topic: z.string().min(1).nullable() });
const messageEdit = z.object({ html: z.string() });
const messagePatch = z.object({ text: z.string() });
const newReaction = z.object({ from: z.string().min(1), reactionType: z.string().min(1) });
const listingHold = z.object({ held: z.boolean() });
const health = z.object({ healthy: z.boolean() });
const clientRejected = z.object({ rejected: z.boolean() });
const clientCertificate = z.object({ certificate: z.string().min(1) });
const delay = z.object({ ms: z.number().int().min(0) });
const notificationCount = z.object({ count: z.number().int().min(0) });
const notification = z.object({ clientState: z.string().nullable().default(null) });
const lifecycle = z.object({ event: z.enum(LIFECYCLE_EVENTS) });
const setupFault = z.object({
	call: z.enum(SETUP_CALLS),
	status: z.number().int().min(400).max(599),
	passes: z.number().int().min(0).default(0)
});
const setupHold = z.object({
	call: z.enum(SETUP_CALLS),
	passes: z.number().int().min(0).default(0)
});
const scriptedFaults = z.object({
	operation: z.enum(CALLING_OPERATIONS),
	faults: z
		.array(
			z.discriminatedUnion('kind', [
				z.object({
					kind: z.literal('rate_limited'),
					retryAfterSeconds: z.number().int().min(0).nullable().default(null)
				}),
				z.object({ kind: z.literal('refused') }),
				z.object({ kind: z.literal('unauthorized') }),
				z.object({ kind: z.literal('claims_challenge') }),
				z.object({ kind: z.literal('forbidden'), namesLicence: z.boolean().default(false) }),
				z.object({ kind: z.literal('unsent') }),
				z.object({ kind: z.literal('unanswered') })
			])
		)
		.min(1)
		.max(100)
});

// A subscription as tests see it: the number of distinct access tokens shows whether each renewal
// came with a fresh one.
export interface SubscriptionView extends Omit<SimulatedSubscription, 'accessTokens'> {
	readonly accessTokenCount: number;
}

// The simulator's HTTP side, on a port of its own: the sign-in pages browsers reach, and the
// control surface tests and developers drive. It serves only the simulator.
export function makeSimulatorServer(
	microsoft: SimulatedMicrosoft,
	graph: SimulatedGraph,
	chats: SimulatedChats
): FastifyInstance {
	const app = makeServer();

	app.get<{ Params: { tenantId: string } }>(
		'/:tenantId/oauth2/v2.0/authorize',
		async (request, reply) => {
			const { tenantId } = request.params;
			const query = readQuery(request.url);
			const problem = microsoft.findRequestProblem(tenantId, query);
			if (problem !== null) return sendHtml(reply, 400, `<p>${escapeHtml(problem)}</p>`);
			// The onboarding app's session signs in at `organizations`, which names no tenant.
			const tenant = microsoft.findTenant(tenantId);
			const hidden = [...query]
				.filter(([name]) => name !== 'login_hint')
				.map(([name, value]) => makeInputHtml('hidden', name, value));
			// The onboarding app's page is its consent page too: the permissions it asks for, and the
			// tenant admin's two answers.
			const buttons = microsoft.isOnboardingApp(query.get('client_id') ?? '')
				? [
						'<p>Permissions requested</p>',
						`<p>${escapeHtml(query.get('scope') ?? '')}</p>`,
						'<button type="submit" name="decision" value="accept">Accept</button>',
						'<button type="submit" name="decision" value="decline">Cancel</button>'
					]
				: ['<button type="submit">Sign in</button>'];
			return sendHtml(
				reply,
				200,
				[
					`<h1>Sign in${tenant === null ? '' : ` to ${escapeHtml(tenant.name)}`}</h1>`,
					'<form method="get" action="login">',
					makeInputHtml('email', 'login', query.get('login_hint') ?? ''),
					...hidden,
					...buttons,
					'</form>'
				].join('\n')
			);
		}
	);

	app.get<{ Params: { tenantId: string } }>(
		'/:tenantId/oauth2/v2.0/login',
		async (request, reply) => {
			const query = readQuery(request.url);
			const outcome = microsoft.signIn(
				request.params.tenantId,
				query,
				query.get('login') ?? '',
				query.get('decision') === 'decline' ? 'decline' : 'accept'
			);
			if (!outcome.ok) return sendHtml(reply, 400, `<p>${escapeHtml(outcome.problem)}</p>`);
			return reply.redirect(outcome.redirectTo, 302);
		}
	);

	app.post<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/users',
		async (request, reply) => {
			const parsed = newUser.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an email and a type' });
			const { displayName, roles, invitationPending, ...rest } = parsed.data;
			if (invitationPending && rest.type !== 'Guest') {
				return reply.code(400).send({ error: 'Only a guest account has an invitation' });
			}
			const user = microsoft.addUser(request.params.tenantId, {
				...rest,
				...(roles === undefined ? {} : { roles }),
				displayName: displayName ?? rest.email.split('@')[0] ?? rest.email
			});
			if (user === null) return reply.code(404).send({ error: 'Unknown tenant' });
			if (invitationPending) microsoft.markInvitationPending(user.id);
			return reply.code(201).send({ id: user.id });
		}
	);

	// A tenant admin gives an account other roles, or takes them away.
	app.post<{ Params: { userId: string } }>(
		'/_control/users/:userId/roles',
		async (request, reply) => {
			const parsed = newRoles.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected the roles' });
			return reply
				.code(microsoft.setRoles(request.params.userId, parsed.data.roles) ? 204 : 404)
				.send();
		}
	);

	// A tenant admin takes an account's Teams licence away, or gives it back.
	app.put<{ Params: { userId: string } }>(
		'/_control/users/:userId/teams-licence',
		async (request, reply) => {
			const parsed = teamsLicence.safeParse(request.body);
			if (!parsed.success)
				return reply.code(400).send({ error: 'Expected whether it is licensed' });
			const { licensed } = parsed.data;
			return reply
				.code(microsoft.setTeamsLicence(request.params.userId, licensed) ? 204 : 404)
				.send();
		}
	);

	// A tenant admin gives an account another address.
	app.put<{ Params: { userId: string } }>(
		'/_control/users/:userId/email',
		async (request, reply) => {
			const parsed = accountAddress.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an email' });
			return reply
				.code(microsoft.setEmail(request.params.userId, parsed.data.email) ? 204 : 404)
				.send();
		}
	);

	// How an account's invitation stands: a guest account's is pending until its person signs in, and
	// a member's is none.
	app.get<{ Params: { userId: string } }>('/_control/users/:userId', async (request, reply) => {
		if (microsoft.findUserById(request.params.userId) === null) {
			return reply.code(404).send({ error: 'Unknown user' });
		}
		return { externalUserState: microsoft.findExternalUserState(request.params.userId) };
	});

	// The tenant admin consents to the bridge reading files, to it reading profile photos, or to it
	// editing and deleting its accounts' messages, or takes the consent back.
	const consents = {
		'file-consent': (tenantId: string, isGranted: boolean) =>
			microsoft.setFileConsent(tenantId, isGranted),
		'photo-consent': (tenantId: string, isGranted: boolean) =>
			microsoft.setPhotoConsent(tenantId, isGranted),
		'edit-consent': (tenantId: string, isGranted: boolean) =>
			microsoft.setEditConsent(tenantId, isGranted)
	};
	for (const [path, setConsent] of Object.entries(consents)) {
		app.put<{ Params: { tenantId: string } }>(
			`/_control/tenants/:tenantId/${path}`,
			async (request, reply) => {
				const parsed = consent.safeParse(request.body);
				if (!parsed.success) {
					return reply.code(400).send({ error: 'Expected whether it is granted' });
				}
				if (!setConsent(request.params.tenantId, parsed.data.granted)) {
					return reply.code(404).send({ error: 'Unknown tenant' });
				}
				return reply.code(204).send();
			}
		);
	}

	// A user is given a profile photo, in place of the one they had, or removes theirs.
	app.put<{ Params: { userId: string } }>(
		'/_control/users/:userId/photo',
		async (request, reply) => {
			const parsed = profilePhoto.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({ error: 'Expected a type and base64 bytes' });
			}
			const { contentType, base64 } = parsed.data;
			const bytes = Buffer.from(base64, 'base64');
			if (!microsoft.setPhoto(request.params.userId, { bytes, contentType })) {
				return reply.code(404).send({ error: 'Unknown user' });
			}
			return reply.code(204).send();
		}
	);
	app.delete<{ Params: { userId: string } }>(
		'/_control/users/:userId/photo',
		async (request, reply) => {
			if (!microsoft.removePhoto(request.params.userId)) {
				return reply.code(404).send({ error: 'Unknown user' });
			}
			return reply.code(204).send();
		}
	);

	app.put('/_control/health', async (request, reply) => {
		const parsed = health.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected healthy' });
		microsoft.setHealthy(parsed.data.healthy);
		return reply.code(204).send();
	});

	app.put('/_control/client-rejected', async (request, reply) => {
		const parsed = clientRejected.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected rejected' });
		microsoft.setClientRejected(parsed.data.rejected);
		return reply.code(204).send();
	});

	// The certificate the tenants know for the app, as when its tenant admin replaced it.
	app.put('/_control/client-certificate', async (request, reply) => {
		const parsed = clientCertificate.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected certificate' });
		if (!microsoft.setClientCertificate(parsed.data.certificate)) {
			return reply.code(400).send({ error: 'Not a PEM certificate' });
		}
		return reply.code(204).send();
	});

	app.put('/_control/delay', async (request, reply) => {
		const parsed = delay.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected ms' });
		microsoft.setDelay(parsed.data.ms);
		return reply.code(204).send();
	});

	app.post('/_control/faults', async (request, reply) => {
		const parsed = scriptedFaults.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected an operation and faults' });
		microsoft.scriptFaults(parsed.data.operation, parsed.data.faults);
		return reply.code(204).send();
	});

	app.delete('/_control/faults', async (_request, reply) => {
		microsoft.clearFaults();
		return reply.code(204).send();
	});

	// The next call of a tenant setup is refused with a status, as Microsoft refuses one for a role or
	// a setting of the tenant.
	app.post('/_control/setup-faults', async (request, reply) => {
		const parsed = setupFault.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected a call and a status' });
		microsoft.scriptSetupFault(parsed.data.call, parsed.data.status, parsed.data.passes);
		return reply.code(204).send();
	});

	// The next call of a tenant setup waits, unanswered, until it is released.
	app.post('/_control/setup-holds', async (request, reply) => {
		const parsed = setupHold.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected a call' });
		microsoft.holdSetupCall(parsed.data.call, parsed.data.passes);
		return reply.code(204).send();
	});
	app.post('/_control/setup-holds/release', async (_request, reply) => {
		microsoft.releaseSetupCalls();
		return reply.code(204).send();
	});

	app.get('/_control/tokens', async () => ({
		tokens: [...microsoft.listIssuedTokens(), ...graph.listValidationTokens()]
	}));

	app.get('/_control/subscriptions', async () => ({
		subscriptions: graph.listSubscriptions().map(makeSubscriptionView)
	}));

	app.put('/_control/notifications/drops', async (request, reply) => {
		const parsed = notificationCount.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected count' });
		graph.dropNextNotifications(parsed.data.count);
		return reply.code(204).send();
	});

	app.put('/_control/notifications/holds', async (request, reply) => {
		const parsed = notificationCount.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected count' });
		graph.holdNextNotifications(parsed.data.count);
		return reply.code(204).send();
	});

	app.post('/_control/notifications/release', async () => ({
		deliveries: await graph.releaseHeldNotifications()
	}));

	app.post<{ Params: { id: string } }>(
		'/_control/subscriptions/:id/notifications',
		async (request, reply) => {
			const parsed = notification.safeParse(request.body ?? {});
			if (!parsed.success) return reply.code(400).send({ error: 'Expected a client state' });
			const delivery = await graph.notify(request.params.id, parsed.data.clientState);
			if (delivery === null) return reply.code(404).send({ error: 'Unknown subscription' });
			return delivery;
		}
	);

	app.post<{ Params: { id: string } }>(
		'/_control/subscriptions/:id/lifecycle',
		async (request, reply) => {
			const parsed = lifecycle.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an event' });
			const delivery = await graph.sendLifecycleEvent(request.params.id, parsed.data.event);
			if (delivery === null) return reply.code(404).send({ error: 'Unknown subscription' });
			return delivery;
		}
	);

	app.delete<{ Params: { id: string } }>('/_control/subscriptions/:id', async (request, reply) => {
		if (!graph.forgetSubscription(request.params.id)) {
			return reply.code(404).send({ error: 'Unknown subscription' });
		}
		return reply.code(204).send();
	});

	app.post('/_control/chats', async (request, reply) => {
		const parsed = newChat.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected a chat type and members' });
		const { chatType, members, topic, createdAt } = parsed.data;
		const created = await chats.createChat(chatType, members, topic, createdAt);
		if (created === null) {
			return reply
				.code(400)
				.send({ error: 'Unknown or repeated members, or a 1:1 of other than two or with a topic' });
		}
		return reply.code(201).send({ id: created.chat.id, ...makePostedView(created.creation) });
	});

	app.post<{ Params: { chatId: string } }>(
		'/_control/chats/:chatId/messages',
		async (request, reply) => {
			const parsed = newMessage.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({ error: 'Expected a sender and a content, images or files' });
			}
			const { from, content, images, files, quotedMessageIds, cards, createdAt } = parsed.data;
			const posted = await chats.postMessage(request.params.chatId, from, content, {
				images: toPastedImages(images),
				files: toAttachedFiles(files),
				quotedMessageIds,
				cards,
				createdAt
			});
			if (posted === null) {
				return reply.code(404).send({ error: 'Unknown chat, sender or quoted message' });
			}
			return reply.code(201).send(makePostedView(posted));
		}
	);

	app.patch<{ Params: { chatId: string; messageId: string } }>(
		'/_control/chats/:chatId/messages/:messageId',
		async (request, reply) => {
			const parsed = messageContent.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({ error: 'Expected a content, images and files' });
			}
			const updated = await chats.updateMessage(
				request.params.chatId,
				request.params.messageId,
				parsed.data.content,
				toPastedImages(parsed.data.images),
				toAttachedFiles(parsed.data.files)
			);
			if (updated === null) return reply.code(404).send({ error: 'Unknown chat or message' });
			return makePostedView(updated);
		}
	);

	app.post<{ Params: { chatId: string; messageId: string } }>(
		'/_control/chats/:chatId/messages/:messageId/edits',
		async (request, reply) => {
			const parsed = messageEdit.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an html' });
			const { chatId, messageId } = request.params;
			const edited = await chats.editMessage(chatId, messageId, parsed.data.html);
			if (edited === null) return reply.code(404).send({ error: 'Unknown chat or message' });
			return reply.code(201).send(makePostedView(edited));
		}
	);

	// Another application edits the message through Graph, with the tags of its images as it read them.
	app.post<{ Params: { chatId: string; messageId: string } }>(
		'/_control/chats/:chatId/messages/:messageId/patches',
		async (request, reply) => {
			const parsed = messagePatch.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected a text' });
			const { chatId, messageId } = request.params;
			const patched = await chats.patchMessage(chatId, messageId, parsed.data.text);
			if (patched === null) return reply.code(404).send({ error: 'Unknown chat or message' });
			return reply.code(201).send(makePostedView(patched));
		}
	);

	// A retention rule erases the message.
	app.delete<{ Params: { chatId: string; messageId: string } }>(
		'/_control/chats/:chatId/messages/:messageId',
		async (request, reply) => {
			const erased = await chats.eraseMessage(request.params.chatId, request.params.messageId);
			if (erased === null) return reply.code(404).send({ error: 'Unknown chat or message' });
			return makePostedView(erased);
		}
	);

	app.post<{ Params: { chatId: string; messageId: string } }>(
		'/_control/chats/:chatId/messages/:messageId/deletion',
		async (request, reply) => {
			const deleted = await chats.deleteMessage(request.params.chatId, request.params.messageId);
			if (deleted === null) return reply.code(404).send({ error: 'Unknown chat or message' });
			return reply.code(201).send(makePostedView(deleted));
		}
	);

	app.delete<{ Params: { chatId: string; messageId: string } }>(
		'/_control/chats/:chatId/messages/:messageId/deletion',
		async (request, reply) => {
			const { chatId, messageId } = request.params;
			const restored = await chats.undoMessageDeletion(chatId, messageId);
			if (restored === null) return reply.code(404).send({ error: 'Unknown chat or message' });
			return makePostedView(restored);
		}
	);

	app.post<{ Params: { chatId: string; messageId: string } }>(
		'/_control/chats/:chatId/messages/:messageId/reactions',
		async (request, reply) => {
			const parsed = newReaction.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected a member and a type' });
			const { chatId, messageId } = request.params;
			const { from, reactionType } = parsed.data;
			const changed = await chats.addReaction(chatId, messageId, from, reactionType);
			if (changed === null)
				return reply.code(404).send({ error: 'Unknown chat, message or member' });
			return reply.code(201).send(makePostedView(changed));
		}
	);

	app.delete<{
		Params: { chatId: string; messageId: string; userId: string; reactionType: string };
	}>(
		'/_control/chats/:chatId/messages/:messageId/reactions/:userId/:reactionType',
		async (request, reply) => {
			const { chatId, messageId, userId, reactionType } = request.params;
			const changed = await chats.removeReaction(chatId, messageId, userId, reactionType);
			if (changed === null)
				return reply.code(404).send({ error: 'Unknown chat, message or member' });
			return makePostedView(changed);
		}
	);

	// A read of the message lists its reactions as they were when it was held, until it is released.
	app.put<{ Params: { chatId: string; messageId: string } }>(
		'/_control/chats/:chatId/messages/:messageId/reactions-listing',
		async (request, reply) => {
			const parsed = listingHold.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected held' });
			const { chatId, messageId } = request.params;
			if (!parsed.data.held) {
				chats.releaseReactionsListing(chatId, messageId);
				return reply.code(204).send();
			}
			if (!chats.holdReactionsListing(chatId, messageId)) {
				return reply.code(404).send({ error: 'Unknown chat or message' });
			}
			return reply.code(204).send();
		}
	);

	app.get<{ Params: { chatId: string } }>(
		'/_control/chats/:chatId/messages',
		async (request, reply) => {
			const messages = chats.findChatMessages(request.params.chatId);
			if (messages === null) return reply.code(404).send({ error: 'Unknown chat' });
			return { messages: messages.map(makeMessageView) };
		}
	);

	app.post<{ Params: { chatId: string } }>(
		'/_control/chats/:chatId/events',
		async (request, reply) => {
			const parsed = systemEvent.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an event detail' });
			const posted = await chats.postSystemEvent(request.params.chatId, parsed.data.eventDetail);
			if (posted === null) return reply.code(404).send({ error: 'Unknown chat' });
			return reply.code(201).send(makePostedView(posted));
		}
	);

	app.post<{ Params: { chatId: string } }>(
		'/_control/chats/:chatId/members',
		async (request, reply) => {
			const parsed = memberChange.safeParse(request.body);
			if (!parsed.success)
				return reply.code(400).send({ error: 'Expected members added or removed' });
			const posted = await chats.changeMembers(request.params.chatId, {
				...parsed.data,
				guestIds: null
			});
			if (posted === null) {
				return reply
					.code(400)
					.send({ error: 'Not a group chat, or members unknown, already in it, or not in it' });
			}
			return reply.code(201).send(makePostedView(posted));
		}
	);

	app.post<{ Params: { chatId: string } }>(
		'/_control/chats/:chatId/topic',
		async (request, reply) => {
			const parsed = topicChange.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({ error: 'Expected a topic, or null to take it away' });
			}
			const posted = await chats.changeTopic(request.params.chatId, parsed.data.topic);
			if (posted === null) return reply.code(400).send({ error: 'Not a group chat' });
			return reply.code(201).send(makePostedView(posted));
		}
	);

	app.post<{ Params: { chatId: string; messageId: string } }>(
		'/_control/chats/:chatId/messages/:messageId/notifications',
		async (request, reply) => {
			const deliveries = await chats.repeatNotification(
				request.params.chatId,
				request.params.messageId
			);
			if (deliveries === null) return reply.code(404).send({ error: 'Unknown chat or message' });
			return { deliveries };
		}
	);

	app.get('/_control/reads', async () => ({ reads: chats.listReads() }));

	app.get<{ Params: { userId: string } }>('/_control/users/:userId/chats', async (request) => ({
		chats: chats
			.listChatsOf(request.params.userId)
			.map(({ id, chatType, memberIds, topic, guestIds }) => ({
				id,
				chatType,
				memberIds,
				topic,
				guestIds
			}))
	}));

	// The account's refresh tokens no longer serve, as when its sessions are revoked.
	app.delete<{ Params: { userId: string } }>(
		'/_control/users/:userId/refresh-tokens',
		async (request, reply) => {
			if (!microsoft.revokeRefreshTokens(request.params.userId)) {
				return reply.code(404).send({ error: 'Unknown user' });
			}
			return reply.code(204).send();
		}
	);

	app.delete<{ Params: { userId: string } }>('/_control/users/:userId', async (request, reply) => {
		if (!microsoft.deleteAccount(request.params.userId)) {
			return reply.code(404).send({ error: 'Unknown user' });
		}
		return reply.code(204).send();
	});

	registerTenantConnectionRoutes(app, microsoft);

	return app;
}

// What tests learn of a message the simulator posted: its id, and how each notification of it went.
function makePostedView(posted: PostedMessage): PostedView {
	return { messageId: posted.message.id, deliveries: posted.deliveries };
}

interface PostedView {
	readonly messageId: string;
	readonly deliveries: PostedMessage['deliveries'];
}

// A chat's message as tests see it: who wrote it, and what it holds, without the writer's name.
function makeMessageView(message: SimulatedMessage): MessageView {
	return {
		id: message.id,
		fromId: message.from?.id ?? null,
		body: message.body,
		images: message.hostedContents.map(({ contentType, bytes }) => ({
			contentType,
			base64: Buffer.from(bytes).toString('base64')
		})),
		quotedMessageIds: getQuotedMessageIds(message.attachments),
		reactions: message.reactions.map(({ reactionType, user }) => ({
			reactionType,
			fromId: user.id
		})),
		isSystemEvent: message.eventDetail !== null,
		createdDateTime: message.createdAt.toISOString(),
		deletedDateTime: message.deletedAt?.toISOString() ?? null,
		lastEditedDateTime: message.lastEditedAt?.toISOString() ?? null
	};
}

interface MessageView {
	readonly id: string;
	readonly fromId: string | null;
	readonly body: MessageBody;
	// The images the message hosts, as tests see them.
	readonly images: readonly { readonly contentType: string; readonly base64: string }[];
	// The messages it replies to with a quote.
	readonly quotedMessageIds: readonly string[];
	// The reactions set on it, and who set each.
	readonly reactions: readonly { readonly reactionType: string; readonly fromId: string }[];
	readonly isSystemEvent: boolean;
	readonly createdDateTime: string;
	// When its writer deleted it, and when it was last edited, or null.
	readonly deletedDateTime: string | null;
	readonly lastEditedDateTime: string | null;
}

function makeSubscriptionView(subscription: SimulatedSubscription): SubscriptionView {
	const { accessTokens, ...rest } = subscription;
	return { ...rest, accessTokenCount: new Set(accessTokens).size };
}
