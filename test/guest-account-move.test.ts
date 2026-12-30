import { afterEach, describe, expect, it } from 'vitest';

import { makeOpenedAnswer } from './harness/chat-answers.js';
import {
	askBot,
	hideIssuedTokens,
	requestSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import { FRENCH_OPENING_NOTICE } from './harness/matrix-user.js';
import {
	addTeamsUser,
	joinPortalRoom,
	waitForContents,
	waitForRoomMessages,
	waitForTeamsCopy,
	type JoinedRoom
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import {
	linkBothAccounts,
	waitForLinkCatchUp,
	waitForSubscription,
	type TwoLinks
} from './harness/subscriptions.js';
import { SERVER_NAME } from './harness/synapse.js';
import { waitForValue } from './harness/wait.js';

// The bridge bot's notice in the portal room of the licensed account's 1:1 with a Teams user, once
// that Teams user has a 1:1 portal room with one of the internal user's guest accounts too (#40).
function makeMoveNotice(tenant: string, roomId: string): string {
	return (
		`Une autre discussion Teams avec cette personne passe par votre compte invité chez ${tenant}, ` +
		`dans ce salon : https://matrix.to/#/${encodeURIComponent(roomId)}?via=${SERVER_NAME}\n` +
		'Ce salon-ci reste relié à l’ancienne discussion, celle de votre compte sous licence.'
	);
}

// What the bridge bot answers to a message written in the licensed account's room once its link is
// broken, while the guest account's still serves.
function makeGoneNotice(roomId: string): string {
	return (
		'Ce message n’a pas été envoyé dans Teams : la liaison de votre compte sous licence est rompue. ' +
		'Écrivez plutôt à cette personne dans le salon qui passe par votre compte invité : ' +
		`https://matrix.to/#/${encodeURIComponent(roomId)}?via=${SERVER_NAME}\n` +
		'Pour rétablir votre liaison, ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link.'
	);
}

// The portal room the internal user joins after those given, and the ghost that invited them.
async function joinNextPortalRoom(
	links: TwoLinks,
	before: readonly JoinedRoom[]
): Promise<JoinedRoom> {
	const { matrix } = links.guest.user;
	const invite = await waitForValue(
		async () =>
			(await matrix.fetchInvites()).find(
				({ roomId }) => !before.some((room) => room.roomId === roomId)
			) ?? null,
		'another portal room'
	);
	await matrix.joinRoom(invite.roomId);
	return { roomId: invite.roomId, ghostUserId: invite.inviter };
}

async function fetchTimeline(links: TwoLinks, room: JoinedRoom): Promise<(string | null)[][]> {
	const messages = await links.guest.user.matrix.fetchRoomMessages(room.roomId);
	return messages.map(({ sender, body }) => [sender, body]);
}

// A Teams chat's messages in their order, by their writer's Teams id, with their contents.
async function fetchTeamsContents(stack: Stack, chatId: string): Promise<(string | null)[][]> {
	const messages = await stack.simulator.listMessages(chatId);
	return messages
		.filter(({ isSystemEvent }) => !isSystemEvent)
		.map(({ fromId, body }) => [fromId, body.content]);
}

const DAY_MS = 24 * 60 * 60_000;

describe('an internal user who moves to a guest account', () => {
	const stack = useStack({ internalUsers: ['lina', 'mona', 'nina'] });
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	// T11 in simulation.
	it("opens a portal room for the chat a partner opens with the guest account, and points the licensed account's room to it once, which keeps relaying", async () => {
		const lina = await stack().registerInternalUser('lina');
		const links = await linkBothAccounts(stack(), lina);
		const pia = await addTeamsUser(stack(), 'Pia', stack().teams.partner);
		const oldChat = await stack().simulator.createChat('oneOnOne', [
			pia.id,
			links.licensed.teamsUserId
		]);
		await stack().simulator.postMessage(oldChat.id, pia.id, '<p>Avant</p>');
		const oldRoom = await joinPortalRoom(links.licensed);
		await waitForContents(links.licensed, oldRoom, 1);

		const newChat = await stack().simulator.createChat('oneOnOne', [
			pia.id,
			links.guest.teamsUserId
		]);
		await stack().simulator.postMessage(newChat.id, pia.id, '<p>Sur le compte invité</p>');
		const newRoom = await joinNextPortalRoom(links, [oldRoom]);
		await waitForContents(links.guest, newRoom, 1);
		await stack().simulator.postMessage(newChat.id, pia.id, '<p>Et là</p>');
		await waitForContents(links.guest, newRoom, 2);
		await stack().simulator.postMessage(oldChat.id, pia.id, '<p>Encore ici</p>');
		await waitForContents(links.licensed, oldRoom, 2);

		const bot = stack().botUserId;
		const ghost = oldRoom.ghostUserId;
		expect(newRoom.roomId).not.toBe(oldRoom.roomId);
		expect(newRoom.ghostUserId).toBe(ghost);
		expect(await fetchTimeline(links, oldRoom)).toEqual([
			[bot, FRENCH_OPENING_NOTICE],
			[ghost, 'Avant'],
			[bot, makeMoveNotice(stack().teams.partner.name, newRoom.roomId)],
			[ghost, 'Encore ici']
		]);
		expect(await fetchTimeline(links, newRoom)).toEqual([
			[bot, FRENCH_OPENING_NOTICE],
			[ghost, 'Sur le compte invité'],
			[ghost, 'Et là']
		]);
		// The internal user's answer in each room goes to its own chat, through its own account.
		const inOldRoom = await lina.matrix.sendText(oldRoom.roomId, 'Réponse dans l’ancien salon');
		await waitForTeamsCopy(stack(), oldChat.id, links.licensed, inOldRoom);
		const inNewRoom = await lina.matrix.sendText(newRoom.roomId, 'Réponse dans le nouveau salon');
		await waitForTeamsCopy(stack(), newChat.id, links.guest, inNewRoom);
		expect(await fetchTeamsContents(stack(), oldChat.id)).toEqual([
			[pia.id, '<p>Avant</p>'],
			[pia.id, '<p>Encore ici</p>'],
			[links.licensed.teamsUserId, 'Réponse dans l’ancien salon']
		]);
		expect(await fetchTeamsContents(stack(), newChat.id)).toEqual([
			[pia.id, '<p>Sur le compte invité</p>'],
			[pia.id, '<p>Et là</p>'],
			[links.guest.teamsUserId, 'Réponse dans le nouveau salon']
		]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("points the licensed account's room, which its link's read opens after the guest account's, once its history is posted", async () => {
		const mona = await stack().registerInternalUser('mona');
		const { home, partner } = stack().teams;
		const licensedId = await stack().simulator.addUser(home.id, mona.entry.email, 'Member');
		const guestId = await stack().simulator.addUser(partner.id, mona.entry.email, 'Guest');
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		const threeDaysAgo = new Date(Date.now() - 3 * DAY_MS);
		const oldChat = await stack().simulator.createChat(
			'oneOnOne',
			[paul.id, licensedId],
			null,
			new Date(threeDaysAgo.getTime() - 60_000)
		);
		await stack().simulator.postMessageAt(
			oldChat.id,
			paul.id,
			'<p>Il y a trois jours</p>',
			threeDaysAgo
		);
		const { roomId, urls } = await requestSignInUrls(stack(), mona);
		await signIn(stack(), urls.get(partner.name) ?? '', mona.entry.email);
		await waitForBotMessage(stack(), mona, roomId, /^Liaison établie/);
		await waitForSubscription(stack(), guestId);
		await waitForLinkCatchUp(stack(), guestId);
		const links: TwoLinks = {
			licensed: { user: mona, teamsUserId: licensedId, roomId },
			guest: { user: mona, teamsUserId: guestId, roomId }
		};
		const newChat = await stack().simulator.createChat('oneOnOne', [paul.id, guestId]);
		await stack().simulator.postMessage(newChat.id, paul.id, '<p>Sur le compte invité</p>');
		const newRoom = await joinNextPortalRoom(links, []);
		await waitForContents(links.guest, newRoom, 1);

		await signIn(stack(), urls.get(home.name) ?? '', mona.entry.email);
		await waitForBotMessage(stack(), mona, roomId, /^Liaison établie/, 2);
		await waitForSubscription(stack(), licensedId);
		await waitForLinkCatchUp(stack(), licensedId);
		const oldRoom = await joinNextPortalRoom(links, [newRoom]);
		await waitForRoomMessages(links.licensed, oldRoom.roomId, 3);

		const bot = stack().botUserId;
		expect(await fetchTimeline(links, oldRoom)).toEqual([
			[bot, FRENCH_OPENING_NOTICE],
			[oldRoom.ghostUserId, 'Il y a trois jours'],
			[bot, makeMoveNotice(partner.name, newRoom.roomId)]
		]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	// What a sponsor that takes a Teams licence back asks of the person, and of no partner of theirs.
	it('opens the new chat by themselves with the chat command, and goes on in it once the licence of their account is taken back', async () => {
		const nina = await stack().registerInternalUser('nina');
		const { home, partner } = stack().teams;
		const links = await linkBothAccounts(stack(), nina);
		const [{ id: subscriptionId }, rita] = [
			await waitForSubscription(stack(), links.licensed.teamsUserId),
			await addTeamsUser(stack(), 'Rita', partner)
		];
		const oldChat = await stack().simulator.createChat('oneOnOne', [
			rita.id,
			links.licensed.teamsUserId
		]);
		await stack().simulator.postMessage(oldChat.id, rita.id, '<p>Avant</p>');
		const oldRoom = await joinPortalRoom(links.licensed);
		await waitForContents(links.licensed, oldRoom, 1);

		const answer = await askBot(stack(), nina, links.guest.roomId, `chat ${rita.email}`);
		const newRoom = await joinNextPortalRoom(links, [oldRoom]);
		await waitForRoomMessages(links.licensed, oldRoom.roomId, 3);
		await stack().simulator.setTeamsLicence(links.licensed.teamsUserId, false);
		await stack().simulator.sendLifecycleEvent(subscriptionId, 'reauthorizationRequired');
		await waitForBotMessage(stack(), nina, links.licensed.roomId, /est rompue/);
		const newChat = (await stack().simulator.listChatsOf(rita.id)).find(
			({ id }) => id !== oldChat.id
		);
		const written = await nina.matrix.sendText(newRoom.roomId, 'Depuis Twake Chat');
		await waitForTeamsCopy(stack(), newChat?.id ?? '', links.guest, written);
		await stack().simulator.postMessage(newChat?.id ?? '', rita.id, '<p>Bien reçu</p>');
		await waitForContents(links.guest, newRoom, 1);
		await nina.matrix.sendText(oldRoom.roomId, 'Au mauvais endroit');
		await waitForRoomMessages(links.licensed, oldRoom.roomId, 5);
		const status = await askBot(stack(), nina, links.guest.roomId, 'status');

		const bot = stack().botUserId;
		expect(answer).toBe(makeOpenedAnswer(rita.email));
		expect(newRoom.roomId).not.toBe(oldRoom.roomId);
		expect(await fetchTimeline(links, oldRoom)).toEqual([
			[bot, FRENCH_OPENING_NOTICE],
			[oldRoom.ghostUserId, 'Avant'],
			[bot, makeMoveNotice(partner.name, newRoom.roomId)],
			[nina.matrix.userId, 'Au mauvais endroit'],
			[bot, makeGoneNotice(newRoom.roomId)]
		]);
		expect([...(newChat?.memberIds ?? [])].sort()).toEqual(
			[links.guest.teamsUserId, rita.id].sort()
		);
		expect(await fetchTeamsContents(stack(), newChat?.id ?? '')).toEqual([
			[links.guest.teamsUserId, 'Depuis Twake Chat'],
			[rita.id, '<p>Bien reçu</p>']
		]);
		expect(status).toContain(`• ${home.name} : rompue`);
		expect(status).not.toContain(`• ${partner.name} : rompue`);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});
});
