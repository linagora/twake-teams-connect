import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { askBot, linkAccount } from './harness/linking.js';
import { linkGuestWithSubscription, waitForInvite } from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import type { TestTenant } from './harness/teams.js';
import { waitForValue } from './harness/wait.js';

// A Teams member without a link, whom their address names in their tenant. The display name is a
// canary: no log line holds it.
interface TeamsMember {
	readonly id: string;
	readonly email: string;
	readonly displayName: string;
}

async function addTeamsMember(
	stack: Stack,
	tenant: TestTenant,
	name: string
): Promise<TeamsMember> {
	const displayName = `${name} ${stack.logGuard.makeCanary()}`;
	const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@${tenant.emailDomain}`;
	const id = await stack.simulator.addUser(tenant.id, email, 'Member', [], displayName);
	return { id, email, displayName };
}

function makeOpenedAnswer(member: TeamsMember): string {
	return `La discussion Teams avec ${member.email} est prête : écrivez-lui dans le salon qui porte son nom.`;
}

function makeUnsupportedAnswer(email: string): string {
	return `La passerelle ne peut pas ouvrir de discussion Teams avec ${email} depuis Twake Chat : demandez à cette personne de vous écrire depuis Teams, la discussion apparaîtra alors ici.`;
}

describe('the chat command', () => {
	const stack = useStack({ internalUsers: ['iris', 'jade', 'kim', 'lea', 'noa'] });

	it("opens a 1:1 Teams chat with a partner their address names, in a portal room where the internal user's first message reaches them, and gives the same back when asked again", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'iris');
		const erin = await addTeamsMember(stack(), stack().teams.partner, 'Erin');
		const text = `Bonjour ${stack().logGuard.makeCanary()}`;

		const answer = await askBot(stack(), guest.user, guest.roomId, `chat ${erin.email}`);
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		await guest.user.matrix.sendText(invite.roomId, text);
		const again = await askBot(stack(), guest.user, guest.roomId, `chat ${erin.email}`);

		expect(answer).toBe(makeOpenedAnswer(erin));
		expect(again).toBe(makeOpenedAnswer(erin));
		expect(invite.isDirect).toBe(true);
		expect(await guest.user.matrix.fetchRoomName(invite.roomId)).toBe(
			`${erin.displayName} (Teams)`
		);
		expect(await guest.user.matrix.fetchInvites()).toEqual([]);
		const chats = await stack().simulator.listChatsOf(erin.id);
		expect(
			chats.map(({ chatType, memberIds }) => ({ chatType, memberIds: [...memberIds].sort() }))
		).toEqual([{ chatType: 'oneOnOne', memberIds: [guest.teamsUserId, erin.id].sort() }]);
		const [chat] = chats;
		const sent = await waitForValue(async () => {
			const messages = await stack().simulator.listMessages(chat?.id ?? '');
			return messages.find(({ fromId }) => fromId === guest.teamsUserId) ?? null;
		}, "the internal user's message in Teams");
		expect(sent.body.content).toContain(text);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that it cannot open the chat, with the advice to start it from Teams, for an address in no domain of a partner tenant of a guest link, even that of one of its members', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'jade');
		const { home, partner } = stack().teams;
		// A member of the partner tenant whose address is in none of its domains: Teams would find
		// them, the domain alone keeps the request from the worker.
		const outsider = `olga-${randomUUID().slice(0, 8)}@example.org`;
		const outsiderId = await stack().simulator.addUser(partner.id, outsider, 'Member', []);
		const addresses = [
			`nobody-${randomUUID().slice(0, 8)}@${partner.emailDomain}`,
			outsider,
			`someone-${randomUUID().slice(0, 8)}@${home.emailDomain}`
		];

		const answers = [];
		for (const address of addresses) {
			answers.push(await askBot(stack(), guest.user, guest.roomId, `chat ${address}`));
		}

		expect(answers).toEqual(addresses.map(makeUnsupportedAnswer));
		expect(await guest.user.matrix.fetchInvites()).toEqual([]);
		expect(await stack().simulator.listChatsOf(outsiderId)).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that it cannot open the chat with a colleague in the home tenant to an internal user whose link there is licensed', async () => {
		const noa = await stack().registerInternalUser('noa');
		const { home } = stack().teams;
		await stack().simulator.addUser(home.id, noa.entry.email, 'Member', []);
		const roomId = await linkAccount(stack(), noa, home.name);
		const hugo = await addTeamsMember(stack(), home, 'Hugo');

		const answer = await askBot(stack(), noa, roomId, `chat ${hugo.email}`);

		expect(answer).toBe(makeUnsupportedAnswer(hugo.email));
		expect(await stack().simulator.listChatsOf(hugo.id)).toEqual([]);
	});

	it('answers chat from an internal user without a link that they have none', async () => {
		const lea = await stack().registerInternalUser('lea');
		const roomId = await stack().openDirectChat(lea.matrix);
		const { partner } = stack().teams;

		const answer = await askBot(stack(), lea, roomId, `chat someone@${partner.emailDomain}`);

		expect(answer).toBe('Vous n’avez aucune liaison.');
	});

	it('answers chat without one address with how to use it, and several addresses with the wait for group chats', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'kim');
		const { partner } = stack().teams;

		const answers = [];
		for (const command of [
			'chat',
			'chat not-an-address',
			`chat a@${partner.emailDomain} b@${partner.emailDomain}`
		]) {
			answers.push(await askBot(stack(), guest.user, guest.roomId, command));
		}

		expect(answers).toEqual([
			'Indiquez l’adresse de la personne : chat <email>.',
			'Indiquez l’adresse de la personne : chat <email>.',
			'Les discussions de groupe ne sont pas encore disponibles : indiquez une seule adresse.'
		]);
	});
});
