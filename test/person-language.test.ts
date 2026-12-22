import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';

import type { PersonLanguageOutcome } from '../src/modules/language/notice-languages.js';
import { UNKNOWN_COMMAND_ANSWERS } from './harness/languages.js';
import { askBot, hideIssuedTokens, waitForBotMessage } from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { fetchPersonLanguageCount } from './harness/metrics.js';
import { linkGuestWithSubscription } from './harness/portal-rooms.js';
import {
	createDatabase,
	fetchKnownLanguages,
	fetchNoticeAudiences,
	migrateUpTo,
	queueNoticeBeforeAudiences,
	saveKnownLanguage
} from './harness/postgres.js';
import {
	getHomeserverProxy,
	getTwakeChat,
	hideTwakeChatTokens,
	useStack,
	type Stack
} from './harness/stack.js';
import { toAllowlistSetting } from './harness/teams.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// How long the bridge goes without asking the server after it failed to answer, short for a test
// to wait it out, long enough for a second message to meet it.
const PAUSE_SECONDS = 8;
// The same, for the describes whose tests start the bridge on a server that does not answer, and
// leave the pause behind for the next test to wait out.
const SHORT_PAUSE_SECONDS = 1;
// The last migration before the one that keeps whom each notice of the outbox speaks to.
const BEFORE_AUDIENCES = '0029_bridge_removal';
// What the bridge logs, once, as it reads that the common settings are not on.
const NOT_ON =
	'the common settings of the Twake Chat server are not on, so that the bridge asks it for no language';
const BOT_DEVICE_ID = 'twake-teams-connect';
// What the bot tells a person in their chat once the bridge is removed, in German: the language
// the server last answered for them, since a removed bridge asks no one, and not the bridge's Italian.
const BRIDGE_REMOVED_IN_GERMAN =
	/^Die Bridge zwischen Twake Chat und Microsoft Teams wurde gelöscht: Es ist keine Verknüpfung mit Teams mehr möglich/;
const devicesAnswer = z.object({ devices: z.array(z.object({ device_id: z.string() })) });

describe("a bridge on a homeserver of Twake Chat, whose language is Italian, and the people's languages (#352)", () => {
	// The people whose language the bridge keeps are named by its allowlist, which it keeps none for
	// otherwise.
	const stack = useStack({
		twakeChat: true,
		internalUsers: ['hilde', 'heidi', 'hilke'],
		env: { BRIDGE_LANGUAGE: 'it', PERSON_LANGUAGE_PAUSE_SECONDS: String(PAUSE_SECONDS) }
	});
	hideTwakeChatTokens(stack);
	// A fault a test left on the server or the homeserver befalls no later test.
	afterEach(() => {
		getTwakeChat(stack()).setMode('up');
		getHomeserverProxy(stack()).setRoomFault('none');
	});

	it('answers a person in the language the server keeps for them, and in their next one when they change it, with no restart', async () => {
		const hans = await stack().registerUser('hans');
		getTwakeChat(stack()).setLanguage(hans.userId, 'de');
		const roomId = await stack().openDirectChat(hans);

		const first = await askBot(stack(), { matrix: hans }, roomId, 'hilfe');
		getTwakeChat(stack()).setLanguage(hans.userId, 'es');
		const second = await askBot(stack(), { matrix: hans }, roomId, 'ayuda');
		getTwakeChat(stack()).setLanguage(hans.userId, 'fr-CA');
		const third = await askBot(stack(), { matrix: hans }, roomId, 'aide');
		getTwakeChat(stack()).setLanguage(hans.userId, 'DE_at');
		const fourth = await askBot(stack(), { matrix: hans }, roomId, 'hilfe');

		expect([first, second, third, fourth]).toEqual([
			UNKNOWN_COMMAND_ANSWERS.de,
			UNKNOWN_COMMAND_ANSWERS.es,
			UNKNOWN_COMMAND_ANSWERS.fr,
			UNKNOWN_COMMAND_ANSWERS.de
		]);
	});

	it("answers in the bridge's language a person for whom the server keeps no language, or none of the seven", async () => {
		const hanna = await stack().registerUser('hanna');
		const pia = await stack().registerUser('pia');
		getTwakeChat(stack()).setLanguage(pia.userId, 'pt');
		const hannaRoom = await stack().openDirectChat(hanna);
		const piaRoom = await stack().openDirectChat(pia);

		const answers = [
			await askBot(stack(), { matrix: hanna }, hannaRoom, 'aiuto'),
			await askBot(stack(), { matrix: pia }, piaRoom, 'ajuda')
		];

		expect(answers).toEqual([UNKNOWN_COMMAND_ANSWERS.it, UNKNOWN_COMMAND_ANSWERS.it]);
	});

	it('writes a notice that waits in the language its person has when it goes out, not the one they had when it came', async () => {
		const server = getTwakeChat(stack());
		const proxy = getHomeserverProxy(stack());
		const hilda = await stack().registerUser('hilda');
		server.setLanguage(hilda.userId, 'de');
		const roomId = await stack().openDirectChat(hilda);
		proxy.setRoomFault({ roomId });

		await hilda.sendText(roomId, 'hilfe');
		await waitUntil(
			async () =>
				proxy.countFaultedRoomCalls() > 0 &&
				server.asks.some(({ about }) => about === hilda.userId),
			'the notice to meet the fault, written in German'
		);
		server.setLanguage(hilda.userId, 'es');
		proxy.setRoomFault('none');
		const answer = await waitForValue(
			async () => (await hilda.fetchMessages(roomId, stack().botUserId))[0]?.body ?? null,
			"the bridge bot's answer",
			{ timeoutMs: 40_000 }
		);

		expect(answer).toBe(UNKNOWN_COMMAND_ANSWERS.es);
	});

	it('answers in the bridge’s language a person the server has no profile for, and asks it about the next person at once', async () => {
		const server = getTwakeChat(stack());
		const nora = await stack().registerUser('nora');
		const otto = await stack().registerUser('otto');
		server.setNoProfile(nora.userId, true);
		server.setLanguage(otto.userId, 'de');
		const noraRoom = await stack().openDirectChat(nora);
		const ottoRoom = await stack().openDirectChat(otto);

		const noraAnswer = await askBot(stack(), { matrix: nora }, noraRoom, 'aiuto');
		const ottoAnswer = await askBot(stack(), { matrix: otto }, ottoRoom, 'hilfe');

		expect([noraAnswer, ottoAnswer]).toEqual([
			UNKNOWN_COMMAND_ANSWERS.it,
			UNKNOWN_COMMAND_ANSWERS.de
		]);
		expect(server.asks.slice(-2).map(({ about }) => about)).toEqual([nora.userId, otto.userId]);
	});

	it("answers in the bridge's language when the server does not answer in time, then does not ask it for the pause, and asks again after", async () => {
		const server = getTwakeChat(stack());
		const hugo = await stack().registerUser('hugo');
		server.setLanguage(hugo.userId, 'de');
		const roomId = await stack().openDirectChat(hugo);
		server.setMode({ slowMs: 2_500 });

		const slow = await askBot(stack(), { matrix: hugo }, roomId, 'hilfe');
		// The server is back, and the bridge leaves it be until the pause is over.
		server.setMode('up');
		const asksBefore = server.asks.length;
		const paused = await askBot(stack(), { matrix: hugo }, roomId, 'hilfe');
		const asksDuringPause = server.asks.length - asksBefore;
		const recovered = await waitForValue(
			async () => {
				const answer = await askBot(stack(), { matrix: hugo }, roomId, 'hilfe');
				return answer === UNKNOWN_COMMAND_ANSWERS.de ? answer : null;
			},
			'the bridge to ask the server again',
			{ timeoutMs: (PAUSE_SECONDS + 20) * 1_000 }
		);

		expect([slow, paused]).toEqual([UNKNOWN_COMMAND_ANSWERS.it, UNKNOWN_COMMAND_ANSWERS.it]);
		expect(asksDuringPause).toBe(0);
		expect(recovered).toBe(UNKNOWN_COMMAND_ANSWERS.de);
	});

	it('signs its bot in at the homeserver under one device, sends the server that session alone and never the token of its application service, and signs in again when the homeserver ends the session', async () => {
		const server = getTwakeChat(stack());
		const hedwig = await stack().registerUser('hedwig');
		server.setLanguage(hedwig.userId, 'de');
		const roomId = await stack().openDirectChat(hedwig);

		const first = await askBot(stack(), { matrix: hedwig }, roomId, 'hilfe');
		const [session] = server.receivedTokens;
		await endSession(stack().homeserverUrl, session ?? '');
		const second = await askBot(stack(), { matrix: hedwig }, roomId, 'hilfe');

		expect([first, second]).toEqual([UNKNOWN_COMMAND_ANSWERS.de, UNKNOWN_COMMAND_ANSWERS.de]);
		expect(server.receivedTokens).not.toContain(stack().appserviceToken);
		expect(server.receivedTokens).not.toContain(stack().doublePuppetToken);
		expect(new Set(server.asks.map(({ signedInAs }) => signedInAs))).toEqual(
			new Set([stack().botUserId, null])
		);
		expect(new Set(server.receivedTokens).size).toBe(2);
		expect(await fetchBotDevices(stack())).toEqual([BOT_DEVICE_ID]);
	});

	it('counts what the server answers: a language of the seven, one of none of them, and none kept, whether the answer has none or the server has no profile', async () => {
		const server = getTwakeChat(stack());
		const gina = await stack().registerUser('gina');
		const gert = await stack().registerUser('gert');
		const gus = await stack().registerUser('gus');
		const gwen = await stack().registerUser('gwen');
		server.setLanguage(gina.userId, 'de');
		server.setLanguage(gert.userId, 'pt');
		server.setNoProfile(gwen.userId, true);
		const ginaRoom = await stack().openDirectChat(gina);
		const gertRoom = await stack().openDirectChat(gert);
		const gusRoom = await stack().openDirectChat(gus);
		const gwenRoom = await stack().openDirectChat(gwen);
		const before = await fetchPersonLanguageCounts(stack());

		await askBot(stack(), { matrix: gina }, ginaRoom, 'hilfe');
		await askBot(stack(), { matrix: gert }, gertRoom, 'ajuda');
		await askBot(stack(), { matrix: gus }, gusRoom, 'aiuto');
		await askBot(stack(), { matrix: gwen }, gwenRoom, 'aiuto');

		const after = await fetchPersonLanguageCounts(stack());
		expect({
			language: after.language - before.language,
			other: after.other - before.other,
			absent: after.absent - before.absent,
			off: after.off - before.off,
			unanswered: after.unanswered - before.unanswered
		}).toEqual({ language: 1, other: 1, absent: 2, off: 0, unanswered: 0 });
	});

	it("keeps writing to a person in the language they last had when the server's answer names none, and in the bridge’s once it answers a language of none of the seven, which a later answer with none leaves be", async () => {
		const server = getTwakeChat(stack());
		const hilde = await stack().registerInternalUser('hilde');
		server.setLanguage(hilde.matrix.userId, 'de');
		const roomId = await stack().openDirectChat(hilde.matrix);

		const answers = [await askBot(stack(), hilde, roomId, 'hilfe')];
		// The answer has no `language`: the server keeps none for them, which is no choice of another.
		server.setLanguage(hilde.matrix.userId, null);
		answers.push(await askBot(stack(), hilde, roomId, 'hilfe'));
		// They chose a language the bridge has no texts in.
		server.setLanguage(hilde.matrix.userId, 'pt');
		answers.push(await askBot(stack(), hilde, roomId, 'hilfe'));
		server.setLanguage(hilde.matrix.userId, null);
		answers.push(await askBot(stack(), hilde, roomId, 'hilfe'));

		expect(answers).toEqual([
			UNKNOWN_COMMAND_ANSWERS.de,
			UNKNOWN_COMMAND_ANSWERS.de,
			UNKNOWN_COMMAND_ANSWERS.it,
			UNKNOWN_COMMAND_ANSWERS.it
		]);
	});

	it('takes a language that is null, empty or not a text for none named, which leaves the language a person had', async () => {
		const server = getTwakeChat(stack());
		const heidi = await stack().registerInternalUser('heidi');
		server.setLanguage(heidi.matrix.userId, 'de');
		const roomId = await stack().openDirectChat(heidi.matrix);

		const answers = [await askBot(stack(), heidi, roomId, 'hilfe')];
		server.setLanguageValue(heidi.matrix.userId, null);
		answers.push(await askBot(stack(), heidi, roomId, 'hilfe'));
		server.setLanguageValue(heidi.matrix.userId, '');
		answers.push(await askBot(stack(), heidi, roomId, 'hilfe'));
		server.setLanguageValue(heidi.matrix.userId, 42);
		answers.push(await askBot(stack(), heidi, roomId, 'hilfe'));

		expect(answers).toEqual(Array.from({ length: 4 }, () => UNKNOWN_COMMAND_ANSWERS.de));
	});

	it('writes to a person in the language the server last answered for them when it does not answer', async () => {
		const server = getTwakeChat(stack());
		const hilke = await stack().registerInternalUser('hilke');
		server.setLanguage(hilke.matrix.userId, 'de');
		const roomId = await stack().openDirectChat(hilke.matrix);

		const answered = await askBot(stack(), hilke, roomId, 'hilfe');
		server.setMode('down');
		const unanswered = await askBot(stack(), hilke, roomId, 'hilfe');

		expect([answered, unanswered]).toEqual([
			UNKNOWN_COMMAND_ANSWERS.de,
			UNKNOWN_COMMAND_ANSWERS.de
		]);
	});
});

describe('a bridge on a homeserver of Twake Chat whose common settings are off (#352)', () => {
	const stack = useStack({
		twakeChat: true,
		twakeChatCommonSettings: 'off',
		env: { BRIDGE_LANGUAGE: 'it' }
	});
	hideTwakeChatTokens(stack);

	it('asks the server nothing and signs its bot in nowhere, says why in its logs, and writes to a person in the language it last knew for them, in its own before any', async () => {
		const server = getTwakeChat(stack());
		const hanna = await stack().registerUser('hanna');
		const hugo = await stack().registerUser('hugo');
		server.setLanguage(hanna.userId, 'de');
		server.setLanguage(hugo.userId, 'de');
		await saveKnownLanguage(stack().databaseUrl, hugo.userId, 'es');
		const hannaRoom = await stack().openDirectChat(hanna);
		const hugoRoom = await stack().openDirectChat(hugo);
		const before = await fetchPersonLanguageCounts(stack());

		const answers = [
			await askBot(stack(), { matrix: hanna }, hannaRoom, 'hilfe'),
			await askBot(stack(), { matrix: hugo }, hugoRoom, 'hilfe')
		];

		expect(answers).toEqual([UNKNOWN_COMMAND_ANSWERS.it, UNKNOWN_COMMAND_ANSWERS.es]);
		expect(server.asks).toEqual([]);
		expect(await fetchBotDevices(stack())).toEqual([]);
		expect(findCommonSettingsLogs(stack())).toEqual([{ commonSettings: 'off', msg: NOT_ON }]);
		expect((await fetchPersonLanguageCounts(stack())).off - before.off).toBe(2);
	});

	it('does the same when its homeserver’s well-known says nothing of the common settings', async () => {
		const server = getTwakeChat(stack());
		getHomeserverProxy(stack()).setTwakeServer(server.url, 'absent');
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain();
		const heike = await stack().registerUser('heike');
		server.setLanguage(heike.userId, 'de');
		const roomId = await stack().openDirectChat(heike);

		const answer = await askBot(stack(), { matrix: heike }, roomId, 'hilfe');

		expect(answer).toBe(UNKNOWN_COMMAND_ANSWERS.it);
		expect(server.asks).toEqual([]);
		expect(await fetchBotDevices(stack())).toEqual([]);
		expect(findCommonSettingsLogs(stack())).toEqual([{ commonSettings: 'absent', msg: NOT_ON }]);
	});
});

describe('a bridge that starts again, on a homeserver of Twake Chat (#352)', () => {
	// A pause of a second, which a test that starts the bridge on a server that does not answer
	// leaves behind, and which the next test waits out before it asks.
	const stack = useStack({
		twakeChat: true,
		internalUsers: ['ilse', 'ida'],
		env: { BRIDGE_LANGUAGE: 'it', PERSON_LANGUAGE_PAUSE_SECONDS: String(SHORT_PAUSE_SECONDS) }
	});
	hideTwakeChatTokens(stack);
	afterEach(() => {
		getTwakeChat(stack()).setMode('up');
	});

	it('keeps the language it last knew for a person the allowlist names, which the server does not answer for the moment', async () => {
		const server = getTwakeChat(stack());
		const ilse = await stack().registerInternalUser('ilse');
		server.setLanguage(ilse.matrix.userId, 'es');
		const roomId = await stack().openDirectChat(ilse.matrix);
		const answered = await askBot(stack(), ilse, roomId, 'ayuda');

		expect(await stack().stopBridge()).toBe(0);
		server.setMode('down');
		await stack().startBridgeAgain();
		const afterStart = await askBot(stack(), ilse, roomId, 'ayuda');

		expect([answered, afterStart]).toEqual([
			UNKNOWN_COMMAND_ANSWERS.es,
			UNKNOWN_COMMAND_ANSWERS.es
		]);
	});

	it('asks the server nothing once it starts as being removed, and tells each person in their chat that it is removed, in the language the server last answered for them', async () => {
		const server = getTwakeChat(stack());
		const ida = await stack().registerInternalUser('ida');
		server.setLanguage(ida.matrix.userId, 'de');
		const roomId = await stack().openDirectChat(ida.matrix);
		await sleep(SHORT_PAUSE_SECONDS * 1_000);
		expect(await askBot(stack(), ida, roomId, 'hilfe')).toBe(UNKNOWN_COMMAND_ANSWERS.de);
		const asksBefore = server.asks.length;

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ BEING_REMOVED: 'true' });
		const removed = await waitForValue(
			async () =>
				(await ida.matrix.fetchMessages(roomId, stack().botUserId)).find(({ body }) =>
					BRIDGE_REMOVED_IN_GERMAN.test(body ?? '')
				) ?? null,
			'the bridge bot to tell that the bridge is removed'
		);

		expect(removed.body).toMatch(BRIDGE_REMOVED_IN_GERMAN);
		expect(server.asks).toHaveLength(asksBefore);
	});
});

// What the bridge bot tells a person in German once the allowlist no longer allows their links.
const LINKS_ENDED_IN_GERMAN = /^Die Zulassungsliste der Bridge erlaubt Ihre Verknüpfung mit /;

// The language the bridge keeps for a person goes with the rest of what it keeps of them, once the
// allowlist stops naming them, and is kept for no one the allowlist does not name (decisions of
// 2026-12-22).
describe('a bridge whose allowlist stops naming a person, on a homeserver of Twake Chat (#352)', () => {
	const stack = useStack({
		twakeChat: true,
		internalUsers: ['irene', 'ivo', 'ina'],
		env: { BRIDGE_LANGUAGE: 'it', PERSON_LANGUAGE_PAUSE_SECONDS: String(SHORT_PAUSE_SECONDS) }
	});
	hideTwakeChatTokens(stack);
	afterEach(async () => {
		getTwakeChat(stack()).setMode('up');
		await hideIssuedTokens(stack());
	});
	// The allowlist as the stack set it, with only these people.
	const naming = (...names: readonly string[]): string =>
		JSON.stringify(
			stack()
				.teams.allowlist.filter(({ name }) => names.includes(name))
				.map(toAllowlistSetting)
		);

	it('forgets the language it kept for a person the allowlist stops naming, and keeps that of the people it still names', async () => {
		const server = getTwakeChat(stack());
		const irene = await stack().registerInternalUser('irene');
		const ivo = await stack().registerInternalUser('ivo');
		server.setLanguage(irene.matrix.userId, 'de');
		server.setLanguage(ivo.matrix.userId, 'de');
		const ireneRoom = await stack().openDirectChat(irene.matrix);
		const ivoRoom = await stack().openDirectChat(ivo.matrix);
		const answered = [
			await askBot(stack(), irene, ireneRoom, 'hilfe'),
			await askBot(stack(), ivo, ivoRoom, 'hilfe')
		];
		const keptBefore = await fetchKnownLanguages(stack().databaseUrl, irene.matrix.userId);

		// The server does not answer once the bridge starts again, so that what it writes in is what it
		// kept: for a person it forgot, the bridge's own language.
		expect(await stack().stopBridge()).toBe(0);
		server.setMode('down');
		await stack().startBridgeAgain({ ALLOWLIST: naming('ivo', 'ina') });
		const afterStart = [
			await askBot(stack(), irene, ireneRoom, 'hilfe'),
			await askBot(stack(), ivo, ivoRoom, 'hilfe')
		];

		expect(answered).toEqual([UNKNOWN_COMMAND_ANSWERS.de, UNKNOWN_COMMAND_ANSWERS.de]);
		expect(keptBefore).toEqual(['de']);
		expect(afterStart).toEqual([UNKNOWN_COMMAND_ANSWERS.it, UNKNOWN_COMMAND_ANSWERS.de]);
		expect(await fetchKnownLanguages(stack().databaseUrl, irene.matrix.userId)).toEqual([]);
		expect(await fetchKnownLanguages(stack().databaseUrl, ivo.matrix.userId)).toEqual(['de']);
	});

	it('tells a person whose links the allowlist ends in the language the server answers, and keeps none of it', async () => {
		const server = getTwakeChat(stack());
		const ina = await linkGuestWithSubscription(stack(), 'ina');
		server.setLanguage(ina.user.matrix.userId, 'de');

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ ALLOWLIST: naming('ivo') });
		const farewell = await waitForBotMessage(stack(), ina.user, ina.roomId, LINKS_ENDED_IN_GERMAN);
		server.setMode('down');
		const afterwards = await askBot(stack(), ina.user, ina.roomId, 'hilfe');

		expect(farewell.body).toMatch(LINKS_ENDED_IN_GERMAN);
		expect(afterwards).toBe(UNKNOWN_COMMAND_ANSWERS.it);
		expect(await fetchKnownLanguages(stack().databaseUrl, ina.user.matrix.userId)).toEqual([]);
	});

	it('keeps no language for a person the allowlist never named, though it writes to them in the language the server answers', async () => {
		const server = getTwakeChat(stack());
		const ilka = await stack().registerUser('ilka');
		server.setLanguage(ilka.userId, 'de');
		const roomId = await stack().openDirectChat(ilka);
		// The last test left the bridge silent about the server for a moment.
		await sleep(SHORT_PAUSE_SECONDS * 1_000);

		const answered = await askBot(stack(), { matrix: ilka }, roomId, 'hilfe');
		server.setMode('down');
		const unanswered = await askBot(stack(), { matrix: ilka }, roomId, 'hilfe');

		expect([answered, unanswered]).toEqual([
			UNKNOWN_COMMAND_ANSWERS.de,
			UNKNOWN_COMMAND_ANSWERS.it
		]);
		expect(await fetchKnownLanguages(stack().databaseUrl, ilka.userId)).toEqual([]);
	});
});

describe('a bridge that upgrades from the build before the audiences of the notices, on a homeserver of Twake Chat (#352)', () => {
	const stack = useStack({ twakeChat: true, env: { BRIDGE_LANGUAGE: 'it' } });
	hideTwakeChatTokens(stack);

	it("sends a notice that an older build queued with no audience as one to the whole room, in the bridge's language, whatever language the person in the room reads, and asks the server nothing", async () => {
		const server = getTwakeChat(stack());
		const heidi = await stack().registerUser('heidi');
		server.setLanguage(heidi.userId, 'de');
		const roomId = await stack().openDirectChat(heidi);
		const toThePerson = await askBot(stack(), { matrix: heidi }, roomId, 'hilfe');
		const asksBefore = server.asks.length;
		// What a bridge of the build before the audiences left in its outbox, which this build reads.
		const olderDatabase = await createDatabase(inject('postgresAdminUrl'));
		await migrateUpTo(olderDatabase, BEFORE_AUDIENCES);
		await queueNoticeBeforeAudiences(olderDatabase, roomId, { kind: 'unknownCommand' });

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ DATABASE_URL: olderDatabase });
		const toTheRoom = await waitForValue(
			async () =>
				(await heidi.fetchMessages(roomId, stack().botUserId)).find(
					({ body }) => body === UNKNOWN_COMMAND_ANSWERS.it
				) ?? null,
			'the notice the older build queued'
		);

		expect([toThePerson, toTheRoom.body]).toEqual([
			UNKNOWN_COMMAND_ANSWERS.de,
			UNKNOWN_COMMAND_ANSWERS.it
		]);
		expect(server.asks).toHaveLength(asksBefore);
		expect(await fetchNoticeAudiences(olderDatabase, roomId)).toEqual([
			{ state: 'done', noticeFor: null }
		]);
	});
});

describe('a bridge whose homeserver names a Twake Chat server that is neither on HTTPS nor local (#352)', () => {
	const stack = useStack({ twakeChat: true, env: { BRIDGE_LANGUAGE: 'it' } });
	hideTwakeChatTokens(stack);

	it('signs its bot nowhere, asks that server nothing, writes in its own language and says why in its logs', async () => {
		getHomeserverProxy(stack()).setTwakeServer('http://twake-chat.example.org');
		const server = getTwakeChat(stack());
		const hans = await stack().registerUser('hans');
		server.setLanguage(hans.userId, 'de');
		const roomId = await stack().openDirectChat(hans);

		const answer = await askBot(stack(), { matrix: hans }, roomId, 'hilfe');

		expect(answer).toBe(UNKNOWN_COMMAND_ANSWERS.it);
		expect(server.asks).toEqual([]);
		expect(await fetchBotDevices(stack())).toEqual([]);
		expect(
			parseLogLines(stack().bridge.process)
				.filter((line) => line['step'] === 'well-known')
				.map((line) => line['msg'])
		).toContain('the Twake Chat server is neither on HTTPS nor local');
	});
});

describe('a Twake Chat server that sends the bridge to another address (#352)', () => {
	const stack = useStack({ twakeChat: true, env: { BRIDGE_LANGUAGE: 'it' } });
	hideTwakeChatTokens(stack);

	it('is not followed, which would carry the session of the bot there, and leaves the bot writing in the bridge’s language', async () => {
		const server = getTwakeChat(stack());
		server.setMode('redirects');
		const hans = await stack().registerUser('hans');
		server.setLanguage(hans.userId, 'de');
		const roomId = await stack().openDirectChat(hans);

		const answer = await askBot(stack(), { matrix: hans }, roomId, 'hilfe');

		expect(answer).toBe(UNKNOWN_COMMAND_ANSWERS.it);
		expect(server.asks).toHaveLength(1);
		expect(server.followed).toEqual([]);
	});
});

describe('a bridge that is not asked to look for the people’s languages (#352)', () => {
	// The setting is left empty, which is unset: a bridge outside the platform is given none, and
	// keeps writing as before whatever the homeserver's well-known names.
	const stack = useStack({
		twakeChat: true,
		env: { PERSON_LANGUAGES_FROM_TWAKE_CHAT: '' }
	});
	hideTwakeChatTokens(stack);

	it('writes in its own language, French by default, and asks the server nothing', async () => {
		const server = getTwakeChat(stack());
		const hans = await stack().registerUser('hans');
		server.setLanguage(hans.userId, 'de');
		const roomId = await stack().openDirectChat(hans);

		const answer = await askBot(stack(), { matrix: hans }, roomId, 'hilfe');

		expect(answer).toBe(UNKNOWN_COMMAND_ANSWERS.fr);
		expect(server.asks).toEqual([]);
	});
});

// What the bridge counted so far of the server's answers to a person's language.
async function fetchPersonLanguageCounts(
	stack: Stack
): Promise<Record<PersonLanguageOutcome, number>> {
	const { metricsUrl } = stack.bridge;
	return {
		language: await fetchPersonLanguageCount(metricsUrl, 'language'),
		other: await fetchPersonLanguageCount(metricsUrl, 'other'),
		absent: await fetchPersonLanguageCount(metricsUrl, 'absent'),
		off: await fetchPersonLanguageCount(metricsUrl, 'off'),
		unanswered: await fetchPersonLanguageCount(metricsUrl, 'unanswered')
	};
}

// What the bridge said as it read the common settings of the homeserver's well-known, and how.
function findCommonSettingsLogs(stack: Stack): { commonSettings: unknown; msg: unknown }[] {
	return parseLogLines(stack.bridge.process)
		.filter((line) => line['commonSettings'] !== undefined)
		.map((line) => ({ commonSettings: line['commonSettings'], msg: line['msg'] }));
}

// Ends the session the token belongs to, as a homeserver does when it signs a device out.
async function endSession(homeserverUrl: string, token: string): Promise<void> {
	const response = await fetch(`${homeserverUrl}/_matrix/client/v3/logout`, {
		method: 'POST',
		headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		body: '{}'
	});
	expect(response.status).toBe(200);
}

// The devices the bridge bot has at the homeserver, as its application service lists them.
async function fetchBotDevices(stack: Stack): Promise<string[]> {
	const response = await fetch(
		`${stack.homeserverUrl}/_matrix/client/v3/devices?user_id=${encodeURIComponent(stack.botUserId)}`,
		{ headers: { authorization: `Bearer ${stack.appserviceToken}` } }
	);
	expect(response.status).toBe(200);
	return devicesAnswer.parse(await response.json()).devices.map(({ device_id: id }) => id);
}
