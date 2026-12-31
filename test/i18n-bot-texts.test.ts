import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { FORMATS } from '../src/i18n/formats.js';
import { describePoll } from '../src/modules/send-queue/poll-text.js';
import {
	ADD_QUESTION_MINUTES,
	COMMAND_NAMES,
	REOPEN_OFFER_MINUTES,
	REOPEN_WORDS_LENGTH,
	renderNotice,
	type ContentNotice,
	type MessageBodies,
	type Notice,
	type RoomNames
} from '../src/notices.js';
import { LANGUAGES, MICROSOFT_ASKS, type Language } from './harness/languages.js';

// A test at the module, which the decision of 2026-12-22, "The tests of the texts and the formats of
// the seven languages stand at the module", allows for what no scenario of a black box reaches: a
// property of every text in each of the seven languages. It renders each notice of the bridge bot
// as the outbox does, with values it can look for, and checks the text of each language for them.
// The black boxes reach what a person's language and a room's do to the bot's answers (#352).

type AnyNotice = Notice | ContentNotice;
type Kind = AnyNotice['kind'];

// A notice and what its text must show of it in a language: the tenants, addresses, names and counts
// it carries, and the commands it names, as they are typed. A notice that names rooms by their ids
// is rendered with the names of the rooms the sample gives, and one that shows a person's own words
// with the messages that hold them, as the outbox reads them.
interface Sample<N extends AnyNotice> {
	readonly notice: N;
	readonly shows: (language: Language) => readonly string[];
	readonly rooms: RoomNames;
	readonly bodies: MessageBodies;
}

// A sample or more for each kind of notice, so that a kind added to the bridge fails the type check
// until its samples are written.
type Samples = { readonly [K in Kind]: readonly Sample<Extract<AnyNotice, { kind: K }>>[] };

function sample<N extends AnyNotice>(
	notice: N,
	shows: Sample<N>['shows'] = () => [],
	rooms: RoomNames = new Map(),
	bodies: MessageBodies = new Map()
): Sample<N> {
	return { notice, shows, rooms, bodies };
}

// Intl separates a number from its unit, and the groups of its digits, with a space of one width
// or another by language: the tests read them all as one space.
function read(text: string): string {
	return text.replace(/\s/gu, ' ');
}

// The quotation marks a language puts around a command, so that it is not read as a word; French
// writes it bare (docs/languages.md).
const COMMAND_QUOTES: Readonly<Record<Language, readonly [string, string]>> = {
	de: ['„', '“'],
	en: ['“', '”'],
	es: ['«', '»'],
	fr: ['', ''],
	it: ['«', '»'],
	ru: ['«', '»'],
	vi: ['“', '”']
};

function quoteCommand(language: Language, command: string): string {
	const [open, close] = COMMAND_QUOTES[language];
	return `${open}${command}${close}`;
}

// What stands for the address in the chat command, as the language writes the help's line.
const EMAIL_PLACEHOLDERS: Readonly<Record<Language, string>> = {
	de: '<E-Mail>',
	en: '<email>',
	es: '<correo>',
	fr: '<email>',
	it: '<e-mail>',
	ru: '<почта>',
	vi: '<email>'
};

const named = (language: Language, ...commands: readonly string[]): string[] =>
	commands.map((command) => quoteCommand(language, command));
const chatCommand = (language: Language): string =>
	quoteCommand(language, `chat ${EMAIL_PLACEHOLDERS[language]}`);
const addCommand = (language: Language): string =>
	quoteCommand(language, `add ${EMAIL_PLACEHOLDERS[language]}`);
// The chat command as the answer to an add in no group names it, with several addresses.
function chatSeveralCommand(language: Language): string {
	const placeholder = EMAIL_PLACEHOLDERS[language];
	return quoteCommand(language, `chat ${placeholder} ${placeholder} ...`);
}
// The chat command as its usage line writes it, with the addresses that may follow the first.
function chatUsageCommand(language: Language): string {
	const placeholder = EMAIL_PLACEHOLDERS[language];
	return quoteCommand(language, `chat ${placeholder} [${placeholder} ...]`);
}

const CONTOSO = 'Contoso';
const FABRIKAM = 'Fabrikam';
const NORTHWIND = 'Northwind Traders';
const ADATUM = 'Adatum';
// A sign-in URL has this path, which no other address of a notice has.
const SIGN_IN_PATH = '/signin/';
const FIRST_URL = `https://bridge.example${SIGN_IN_PATH}aaaa1111`;
const SECOND_URL = `https://bridge.example${SIGN_IN_PATH}bbbb2222`;
const ROOM_URL = 'https://chat.example/#/room/!abcdef:example.org';
// The portal rooms of the groups a question lists, and the days they opened, at noon in UTC, which
// is the same day in Paris time.
const ROOM_ONE = '!one:example.org';
const ROOM_TWO = '!two:example.org';
const ROOM_THREE = '!three:example.org';
const FIRST_DAY = new Date(Date.UTC(2026, 11, 12, 12));
const SECOND_DAY = new Date(Date.UTC(2026, 11, 14, 12));
const THIRD_DAY = new Date(Date.UTC(2026, 11, 19, 12));
const EMAIL = 'ada@example.org';
// The addresses of a group chat's request, as its notices write them.
const EMAILS = `${EMAIL}, grace@example.org`;
const URLS_OF_ONE = [{ tenant: CONTOSO, url: FIRST_URL }];
const URLS_OF_TWO = [...URLS_OF_ONE, { tenant: FABRIKAM, url: SECOND_URL }];
const SHOWN_OF_ONE = [CONTOSO, FIRST_URL];
const SHOWN_OF_TWO = [...SHOWN_OF_ONE, FABRIKAM, SECOND_URL];

// The links the allowlist ended, as the bridge sorts them: the tenants it still names, and how many
// it no longer declares, which the text counts together.
function endedLinks(
	...tenants: readonly (string | null)[]
): Sample<Extract<Notice, { kind: 'linksEndedByAllowlist' }>> {
	const removed = tenants.filter((tenant) => tenant === null).length;
	return sample({ kind: 'linksEndedByAllowlist', tenants: [...tenants] }, (language) => [
		...tenants.filter((tenant) => tenant !== null),
		...(removed > 1 ? [FORMATS[language].count(removed)] : [])
	]);
}

// A count of images that a text shows, but for one, which a text may write as an image.
function imagesNotShown(count: number): Sample<Extract<Notice, { kind: 'imagesNotShown' }>> {
	return sample({ kind: 'imagesNotShown', count }, (language) =>
		count > 1 ? [FORMATS[language].count(count)] : []
	);
}

const FILE_NAMES = ['rapport.pdf', 'Plan d’été.pptx', 'budget.xlsx'];

// The 1:1s an offer to reopen lists or leaves out, by their portal rooms, which carry their Teams
// user's name with the ending every one has; and the messages that gave the person's own words.
const PARTNER_ROOMS: RoomNames = new Map([
	[ROOM_ONE, 'Ada Lovelace (Teams)'],
	[ROOM_TWO, 'Grace Hopper (Teams)'],
	[ROOM_THREE, 'Alan Turing (Teams)']
]);
const NO_CHATS = { chats: [], more: 0 };
const ONE_CHAT = { chats: [{ roomId: ROOM_ONE, tenant: CONTOSO }], more: 0 };
const TWO_CHATS = {
	chats: [...ONE_CHAT.chats, { roomId: ROOM_TWO, tenant: FABRIKAM }],
	more: 1_234
};
const LOST_CHATS = { chats: [{ roomId: ROOM_THREE, tenant: null }], more: 2 };
const NEW_WORDS_EVENT = '$new';
const OLD_WORDS_EVENT = '$old';
const OWN_WORDS: MessageBodies = new Map([
	[NEW_WORDS_EVENT, 'reopen new Salut, c’est par ici\nmaintenant'],
	[OLD_WORDS_EVENT, 'Reopen  OLD  Je déménage']
]);
const OFFER_COMMANDS = ['• reopen yes', '• reopen new', '• reopen old'];

const SAMPLES: Samples = {
	help: [sample({ kind: 'help' }, () => COMMAND_NAMES.map((command) => `• ${command}`))],
	unencryptedDirectChat: [
		sample({ kind: 'unencryptedDirectChat' }, (language) => named(language, 'help'))
	],
	unknownCommand: [sample({ kind: 'unknownCommand' }, (language) => named(language, 'help'))],
	notOnAllowlist: [sample({ kind: 'notOnAllowlist' })],
	signInUrls: [
		sample({ kind: 'signInUrls', urls: URLS_OF_ONE, preparing: [] }, () => SHOWN_OF_ONE),
		sample({ kind: 'signInUrls', urls: URLS_OF_TWO, preparing: [] }, () => SHOWN_OF_TWO),
		sample({ kind: 'signInUrls', urls: URLS_OF_ONE, preparing: [FABRIKAM] }, () => [
			...SHOWN_OF_ONE,
			FABRIKAM
		]),
		sample({ kind: 'signInUrls', urls: [], preparing: [CONTOSO] }, () => [CONTOSO]),
		sample({ kind: 'signInUrls', urls: [], preparing: [CONTOSO, FABRIKAM, NORTHWIND] }, () => [
			CONTOSO,
			FABRIKAM,
			NORTHWIND
		])
	],
	firstSignInUrls: [
		sample({ kind: 'firstSignInUrls', urls: URLS_OF_ONE, preparing: [] }, (language) => [
			...SHOWN_OF_ONE,
			...named(language, 'unlink', 'help')
		]),
		sample({ kind: 'firstSignInUrls', urls: URLS_OF_TWO, preparing: [] }, (language) => [
			...SHOWN_OF_TWO,
			...named(language, 'unlink', 'help')
		]),
		sample({ kind: 'firstSignInUrls', urls: URLS_OF_ONE, preparing: [FABRIKAM] }, (language) => [
			...SHOWN_OF_ONE,
			FABRIKAM,
			...named(language, 'unlink', 'help')
		]),
		sample(
			{ kind: 'firstSignInUrls', urls: URLS_OF_ONE, preparing: [FABRIKAM, NORTHWIND] },
			(language) => [...SHOWN_OF_ONE, FABRIKAM, NORTHWIND, ...named(language, 'unlink', 'help')]
		),
		sample({ kind: 'firstSignInUrls', urls: [], preparing: [CONTOSO] }, (language) => [
			CONTOSO,
			...named(language, 'unlink', 'help')
		]),
		sample({ kind: 'firstSignInUrls', urls: [], preparing: [CONTOSO, FABRIKAM] }, (language) => [
			CONTOSO,
			FABRIKAM,
			...named(language, 'unlink', 'help')
		])
	],
	addedSignInUrls: [
		sample({ kind: 'addedSignInUrls', urls: URLS_OF_ONE }, () => SHOWN_OF_ONE),
		sample({ kind: 'addedSignInUrls', urls: URLS_OF_TWO }, () => SHOWN_OF_TWO)
	],
	readySignInUrls: [
		sample({ kind: 'readySignInUrls', urls: URLS_OF_ONE }, () => SHOWN_OF_ONE),
		sample({ kind: 'readySignInUrls', urls: URLS_OF_TWO }, () => SHOWN_OF_TWO)
	],
	tenantsBeingPrepared: [
		sample({ kind: 'tenantsBeingPrepared', tenants: [CONTOSO] }, () => [CONTOSO]),
		sample({ kind: 'tenantsBeingPrepared', tenants: [CONTOSO, FABRIKAM, NORTHWIND] }, () => [
			CONTOSO,
			FABRIKAM,
			NORTHWIND
		])
	],
	allLinked: [sample({ kind: 'allLinked' }, (language) => named(language, 'status'))],
	linkStatus: [
		sample(
			{
				kind: 'linkStatus',
				tenants: [
					{
						tenant: CONTOSO,
						linkKind: 'licensed',
						broken: false,
						beingPrepared: false,
						receivesEvents: true,
						otherAddress: null
					}
				]
			},
			() => [CONTOSO]
		),
		sample(
			{
				kind: 'linkStatus',
				tenants: [
					{
						tenant: CONTOSO,
						linkKind: null,
						broken: false,
						beingPrepared: false,
						receivesEvents: true,
						otherAddress: null
					},
					{
						tenant: FABRIKAM,
						linkKind: 'guest',
						broken: false,
						beingPrepared: false,
						receivesEvents: false,
						otherAddress: null
					},
					{
						tenant: NORTHWIND,
						linkKind: 'licensed',
						broken: true,
						beingPrepared: false,
						receivesEvents: true,
						otherAddress: null
					},
					{
						tenant: ADATUM,
						linkKind: 'guest',
						broken: true,
						beingPrepared: false,
						receivesEvents: false,
						otherAddress: null
					}
				]
			},
			(language) => [CONTOSO, FABRIKAM, NORTHWIND, ADATUM, ...named(language, 'link')]
		),
		sample(
			{
				kind: 'linkStatus',
				tenants: [
					{
						tenant: CONTOSO,
						linkKind: 'licensed',
						broken: false,
						beingPrepared: false,
						receivesEvents: true,
						otherAddress: null
					},
					{
						tenant: FABRIKAM,
						linkKind: null,
						broken: false,
						beingPrepared: true,
						receivesEvents: true,
						otherAddress: null
					}
				]
			},
			() => [CONTOSO, FABRIKAM]
		),
		sample(
			{
				kind: 'linkStatus',
				tenants: [
					{
						tenant: CONTOSO,
						linkKind: 'guest',
						broken: false,
						beingPrepared: false,
						receivesEvents: false,
						otherAddress: 'ana@contoso.example'
					}
				]
			},
			() => [CONTOSO, 'ana@contoso.example']
		)
	],
	linkHasOtherAddress: [
		sample(
			{
				kind: 'linkHasOtherAddress',
				tenant: CONTOSO,
				accountEmail: 'ana@contoso.example',
				entryEmail: 'ana.silva@contoso.example'
			},
			(language) => [
				CONTOSO,
				'ana@contoso.example',
				'ana.silva@contoso.example',
				...named(language, `unlink ${CONTOSO}`, 'link', 'chat')
			]
		)
	],
	unlinked: [
		sample({ kind: 'unlinked', tenants: [CONTOSO] }, () => [CONTOSO]),
		sample({ kind: 'unlinked', tenants: [CONTOSO, FABRIKAM, NORTHWIND] }, () => [
			CONTOSO,
			FABRIKAM,
			NORTHWIND
		])
	],
	linksEndedByAllowlist: [
		endedLinks(CONTOSO),
		endedLinks(CONTOSO, FABRIKAM),
		endedLinks(null),
		endedLinks(CONTOSO, null),
		endedLinks(null, null, null),
		endedLinks(NORTHWIND, CONTOSO, null, null, null)
	],
	bridgeRemoved: [sample({ kind: 'bridgeRemoved' })],
	portalRoomUnbridged: [sample({ kind: 'portalRoomUnbridged' })],
	portalRoomClosed: [
		sample({ kind: 'portalRoomClosed', cause: 'no_link' }, (language) => named(language, 'link')),
		sample({ kind: 'portalRoomClosed', cause: 'removed' }, (language) => [chatCommand(language)])
	],
	noLink: [
		sample({ kind: 'noLink', tenant: null, preparing: [] }),
		sample({ kind: 'noLink', tenant: CONTOSO, preparing: [] }, () => [CONTOSO]),
		sample({ kind: 'noLink', tenant: null, preparing: [CONTOSO, FABRIKAM] }, () => [
			CONTOSO,
			FABRIKAM
		])
	],
	unknownTenant: [
		sample({ kind: 'unknownTenant', tenants: [CONTOSO, FABRIKAM] }, () => [CONTOSO, FABRIKAM])
	],
	linked: [
		sample({ kind: 'linked', tenant: CONTOSO, linkKind: 'guest', email: EMAIL }, () => [
			CONTOSO,
			EMAIL
		]),
		sample({ kind: 'linked', tenant: FABRIKAM, linkKind: 'licensed', email: EMAIL }, () => [
			FABRIKAM,
			EMAIL
		])
	],
	cannotReceiveEvents: [sample({ kind: 'cannotReceiveEvents', tenant: CONTOSO }, () => [CONTOSO])],
	linkBroken: [
		sample(
			{ kind: 'linkBroken', tenant: CONTOSO, url: FIRST_URL, reason: 'SIGN_IN_REQUIRED' },
			() => [CONTOSO, FIRST_URL]
		),
		sample(
			{ kind: 'linkBroken', tenant: FABRIKAM, url: SECOND_URL, reason: 'QUOTA_REACHED' },
			() => [FABRIKAM, SECOND_URL]
		),
		sample(
			{ kind: 'linkBroken', tenant: FABRIKAM, url: SECOND_URL, reason: 'ACCOUNT_REFUSED' },
			(language) => [FABRIKAM, SECOND_URL, ...named(language, 'reopen')]
		)
	],
	chatUsage: [sample({ kind: 'chatUsage' }, (language) => [chatUsageCommand(language)])],
	groupChatNotYet: [
		sample({ kind: 'groupChatNotYet' }, (language) => [chatUsageCommand(language)])
	],
	groupChatOpened: [sample({ kind: 'groupChatOpened', emails: EMAILS }, () => [EMAILS])],
	groupChatUnsupported: [sample({ kind: 'groupChatUnsupported', emails: EMAILS }, () => [EMAILS])],
	groupChatUnknown: [sample({ kind: 'groupChatUnknown', emails: EMAILS }, () => [EMAILS])],
	groupChatNoLink: [sample({ kind: 'groupChatNoLink' })],
	groupChatAllLinked: [sample({ kind: 'groupChatAllLinked', emails: EMAILS }, () => [EMAILS])],
	groupChatOpenedNoRoom: [
		sample({ kind: 'groupChatOpenedNoRoom', emails: EMAILS }, () => [EMAILS])
	],
	addUsage: [sample({ kind: 'addUsage' }, (language) => [addCommand(language)])],
	addNoGroup: [sample({ kind: 'addNoGroup' }, (language) => [chatSeveralCommand(language)])],
	addWhichGroup: [
		// Groups with names of their own: each on a line, numbered, and the minutes the question waits.
		sample(
			{
				kind: 'addWhichGroup',
				email: EMAIL,
				groups: [
					{ roomId: ROOM_ONE, openedAt: FIRST_DAY },
					{ roomId: ROOM_TWO, openedAt: SECOND_DAY }
				]
			},
			(language) => [EMAIL, FORMATS[language].count(ADD_QUESTION_MINUTES), '1. Alpha', '2. Beta'],
			new Map([
				[ROOM_ONE, 'Alpha'],
				[ROOM_TWO, 'Beta']
			])
		),
		// Two groups that share a name: the day their room opened tells them apart.
		sample(
			{
				kind: 'addWhichGroup',
				email: EMAIL,
				groups: [
					{ roomId: ROOM_ONE, openedAt: FIRST_DAY },
					{ roomId: ROOM_TWO, openedAt: SECOND_DAY },
					{ roomId: ROOM_THREE, openedAt: THIRD_DAY }
				]
			},
			(language) => [
				'1. Projet',
				FORMATS[language].day(FIRST_DAY),
				'2. Autre',
				'3. projet',
				FORMATS[language].day(THIRD_DAY)
			],
			new Map([
				[ROOM_ONE, 'Projet'],
				[ROOM_TWO, 'Autre'],
				[ROOM_THREE, 'projet']
			])
		),
		// Rooms with no name, or whose name was not read: each is a group without a name.
		sample(
			{
				kind: 'addWhichGroup',
				email: EMAIL,
				groups: [
					{ roomId: ROOM_ONE, openedAt: FIRST_DAY },
					{ roomId: ROOM_TWO, openedAt: SECOND_DAY }
				]
			},
			(language) => [EMAIL, '1.', '2.', FORMATS[language].day(FIRST_DAY)],
			new Map([[ROOM_ONE, null]])
		)
	],
	addWrongNumber: [3, 1_234].map((count) =>
		sample({ kind: 'addWrongNumber', count }, (language) => [FORMATS[language].count(count)])
	),
	addGroupGone: [sample({ kind: 'addGroupGone' }, (language) => [addCommand(language)])],
	addAdded: [
		sample(
			{ kind: 'addAdded', email: EMAIL, roomId: ROOM_ONE },
			() => [EMAIL, 'Alpha'],
			new Map([[ROOM_ONE, 'Alpha']])
		),
		sample({ kind: 'addAdded', email: EMAIL, roomId: ROOM_ONE }, () => [EMAIL])
	],
	addAlready: [
		sample(
			{ kind: 'addAlready', email: EMAIL, roomId: ROOM_ONE },
			() => [EMAIL, 'Alpha'],
			new Map([[ROOM_ONE, 'Alpha']])
		),
		sample({ kind: 'addAlready', email: EMAIL, roomId: ROOM_ONE }, () => [EMAIL])
	],
	addUnreachable: [sample({ kind: 'addUnreachable', email: EMAIL }, () => [EMAIL])],
	addUnsupported: [sample({ kind: 'addUnsupported', email: EMAIL }, () => [EMAIL])],
	addFailed: [sample({ kind: 'addFailed', email: EMAIL }, () => [EMAIL])],
	addLinkBroken: [
		sample({ kind: 'addLinkBroken', email: EMAIL }, (language) => [
			EMAIL,
			...named(language, 'link')
		])
	],
	reopenOffer: [
		// One chat, with the bridge's own messages.
		sample(
			{
				kind: 'reopenOffer',
				chats: ONE_CHAT,
				lost: NO_CHATS,
				newWordsEventId: null,
				oldWordsEventId: null,
				tellsOldChats: true
			},
			(language) => [
				`1. Ada Lovelace (${CONTOSO})`,
				...Object.values(CATALOGUES[language].bot.reopenings.messages),
				FORMATS[language].count(REOPEN_OFFER_MINUTES),
				...OFFER_COMMANDS
			],
			PARTNER_ROOMS
		),
		// More chats than one offer lists, one that no guest account reaches, and the person's own words.
		sample(
			{
				kind: 'reopenOffer',
				chats: TWO_CHATS,
				lost: LOST_CHATS,
				newWordsEventId: NEW_WORDS_EVENT,
				oldWordsEventId: OLD_WORDS_EVENT,
				tellsOldChats: true
			},
			(language) => [
				`1. Ada Lovelace (${CONTOSO})`,
				`2. Grace Hopper (${FABRIKAM})`,
				FORMATS[language].count(TWO_CHATS.more),
				'Alan Turing',
				'Salut, c’est par ici maintenant',
				'Je déménage',
				...OFFER_COMMANDS,
				'• reopen 1 2'
			],
			PARTNER_ROOMS,
			OWN_WORDS
		),
		// Rooms whose names were not read, and an account that writes no more in the old chats.
		sample(
			{
				kind: 'reopenOffer',
				chats: { ...TWO_CHATS, more: 1 },
				lost: NO_CHATS,
				newWordsEventId: null,
				oldWordsEventId: OLD_WORDS_EVENT,
				tellsOldChats: false
			},
			(language) => [CONTOSO, FABRIKAM, CATALOGUES[language].bot.reopenings.messages.inNewChat],
			new Map([[ROOM_ONE, null]]),
			OWN_WORDS
		)
	],
	reopenNothing: [
		sample({ kind: 'reopenNothing', lost: NO_CHATS }),
		sample({ kind: 'reopenNothing', lost: LOST_CHATS }, () => ['Alan Turing'], PARTNER_ROOMS)
	],
	reopenUsage: [
		sample({ kind: 'reopenUsage' }, (language) => [
			...named(language, 'reopen', 'reopen yes'),
			'reopen new <',
			'reopen old <',
			FORMATS[language].count(REOPEN_WORDS_LENGTH)
		])
	],
	reopenWrongNumber: [3, 1_234].map((count) =>
		sample({ kind: 'reopenWrongNumber', count }, (language) => [
			FORMATS[language].count(count),
			...named(language, 'reopen yes')
		])
	),
	reopenStarted: [1, 2, 1_234].map((count) =>
		sample({ kind: 'reopenStarted', count }, (language) =>
			count > 1 ? [FORMATS[language].count(count)] : []
		)
	),
	reopenRunning: [1, 1_234].map((left) =>
		sample({ kind: 'reopenRunning', left }, (language) => [FORMATS[language].count(left)])
	),
	reopenDone: [
		sample({ kind: 'reopenDone', reopened: 1, notOpened: NO_CHATS, notTold: NO_CHATS }),
		sample(
			{ kind: 'reopenDone', reopened: 1_234, notOpened: LOST_CHATS, notTold: ONE_CHAT },
			(language) => [
				FORMATS[language].count(1_234),
				'Alan Turing',
				`Ada Lovelace (${CONTOSO})`,
				...named(language, 'reopen')
			],
			PARTNER_ROOMS
		),
		sample(
			{ kind: 'reopenDone', reopened: 0, notOpened: ONE_CHAT, notTold: NO_CHATS },
			(language) => [`Ada Lovelace (${CONTOSO})`, ...named(language, 'reopen')],
			PARTNER_ROOMS
		)
	],
	chatOpened: [sample({ kind: 'chatOpened', email: EMAIL }, () => [EMAIL])],
	chatUnsupported: [sample({ kind: 'chatUnsupported', email: EMAIL }, () => [EMAIL])],
	chatFailed: [sample({ kind: 'chatFailed', email: EMAIL }, () => [EMAIL])],
	chatLinkBroken: [
		sample({ kind: 'chatLinkBroken', email: EMAIL, tenant: CONTOSO }, (language) => [
			EMAIL,
			CONTOSO,
			...named(language, 'link')
		])
	],
	chatBeingPrepared: [
		sample({ kind: 'chatBeingPrepared', email: EMAIL, tenant: FABRIKAM }, () => [EMAIL, FABRIKAM])
	],
	chatEncrypted: [sample({ kind: 'chatEncrypted', email: EMAIL }, () => [EMAIL])],
	sendFailed: [sample({ kind: 'sendFailed' })],
	sendUnsupported: [sample({ kind: 'sendUnsupported' })],
	sendUnknown: [sample({ kind: 'sendUnknown' })],
	sendLinkBroken: [
		sample({ kind: 'sendLinkBroken', guestRoomUrl: null }, (language) => named(language, 'link')),
		sample({ kind: 'sendLinkBroken', guestRoomUrl: ROOM_URL }, (language) => [
			ROOM_URL,
			...named(language, 'link')
		])
	],
	imageTooLarge: [sample({ kind: 'imageTooLarge', maxMegabytes: 3 }, () => ['3'])],
	fileNotSent: [sample({ kind: 'fileNotSent' })],
	imagesNotShown: [1, 2, 5, 21, 1_234].map(imagesNotShown),
	filesNotShown: [1, 2, 3].map((count) => {
		const names = FILE_NAMES.slice(0, count);
		return sample({ kind: 'filesNotShown', names }, () => names);
	}),
	attachmentsNotShown: [sample({ kind: 'attachmentsNotShown' })],
	textCut: [sample({ kind: 'textCut' })],
	reactionNotSent: [sample({ kind: 'reactionNotSent' })],
	reactionNotTakenBack: [sample({ kind: 'reactionNotTakenBack' })],
	editNotSent: [sample({ kind: 'editNotSent' })],
	deletionNotSent: [sample({ kind: 'deletionNotSent' })],
	changeTooOld: [sample({ kind: 'changeTooOld' })],
	messageNotSent: [sample({ kind: 'messageNotSent' })],
	roomForgotten: [sample({ kind: 'roomForgotten' })],
	editNotShown: [sample({ kind: 'editNotShown' })],
	openingNotice: [
		sample({ kind: 'openingNotice', editsCross: false }),
		sample({ kind: 'openingNotice', editsCross: true })
	],
	inviteRevoked: [sample({ kind: 'inviteRevoked' })],
	inviteRevokedGroup: [
		sample({ kind: 'inviteRevokedGroup' }, (language) => [addCommand(language)])
	],
	memberAdditionUnsupported: [sample({ kind: 'memberAdditionUnsupported' })],
	memberAdditionFailed: [sample({ kind: 'memberAdditionFailed' })],
	memberRemovalUnsupported: [sample({ kind: 'memberRemovalUnsupported' })],
	memberRemovalFailed: [sample({ kind: 'memberRemovalFailed' })],
	roomEncrypted: [sample({ kind: 'roomEncrypted' })],
	ghostInviteDeclined: [
		sample({ kind: 'ghostInviteDeclined' }, (language) => [chatCommand(language)])
	],
	guestAccountRoom: [
		sample({ kind: 'guestAccountRoom', tenant: CONTOSO, url: ROOM_URL }, () => [CONTOSO, ROOM_URL])
	]
};

// What a text that was not filled in leaves behind: a template's hole, a printf's, a value the code
// had none for.
const LEFTOVERS = /\$\{|\{\w*\}|%[sd]|\bundefined\b|\bNaN\b|\[object |\bnull\b/u;

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

const SAMPLED_NOTICES = Object.values(SAMPLES).flat();

describe('every notice of the bridge bot, written in each of the seven languages', () => {
	it.each(LANGUAGES)(
		'shows the values of each notice and names its commands as they are typed, in %s',
		(language) => {
			for (const { notice, shows, rooms, bodies } of SAMPLED_NOTICES) {
				const where = `${notice.kind} ${JSON.stringify(notice)}`;
				const written = renderNotice(notice, language, rooms, bodies);
				const text = read(written);

				expect(text, where).not.toBe('');
				expect(text, where).not.toMatch(LEFTOVERS);
				for (const value of shows(language)) {
					expect(text, `${where} shows ${value}`).toContain(read(value));
					// An address a person opens ends its line, with no punctuation that a click would take.
					if (value.startsWith('https://')) {
						expect(written, `${where} ends ${value}`).toMatch(
							new RegExp(`${escapeRegExp(value)}(\\n|$)`, 'u')
						);
					}
				}
			}
		}
	);

	it('tells what Microsoft asks at a sign-in URL on a line of its own, right after the lines of URLs, in each message that gives one', () => {
		const givingUrls = SAMPLED_NOTICES.filter(({ notice }) =>
			renderNotice(notice, 'en').includes(SIGN_IN_PATH)
		);

		expect(new Set(givingUrls.map(({ notice }) => notice.kind))).toEqual(
			new Set<Kind>([
				'signInUrls',
				'firstSignInUrls',
				'addedSignInUrls',
				'readySignInUrls',
				'linkBroken'
			])
		);
		for (const language of LANGUAGES) {
			for (const { notice } of givingUrls) {
				const lines = renderNotice(notice, language).split('\n');
				const lastUrl = lines.findLastIndex((line) => line.includes(SIGN_IN_PATH));

				expect(lines[lastUrl + 1], `${notice.kind} in ${language}`).toBe(MICROSOFT_ASKS[language]);
			}
		}
	});

	it('writes each notice differently in each language, so that no catalogue is a copy of another', () => {
		for (const { notice, rooms, bodies } of SAMPLED_NOTICES) {
			const texts = LANGUAGES.map((language) => renderNotice(notice, language, rooms, bodies));

			expect(new Set(texts).size, `${notice.kind} ${JSON.stringify(notice)}`).toBe(
				LANGUAGES.length
			);
		}
	});

	it('keeps the name of a group on its line, whatever the spaces and line breaks the name holds, so that it never reads as the next line of the question', () => {
		const question: Notice = {
			kind: 'addWhichGroup',
			email: EMAIL,
			groups: [
				{ roomId: ROOM_ONE, openedAt: FIRST_DAY },
				{ roomId: ROOM_TWO, openedAt: SECOND_DAY }
			]
		};
		const rooms: RoomNames = new Map([
			[ROOM_ONE, 'Projet\n2. Autre'],
			[ROOM_TWO, '  Beta\r\n\t ']
		]);

		for (const language of LANGUAGES) {
			const [, ...lines] = renderNotice(question, language, rooms).split('\n');

			expect(lines, language).toEqual(['1. Projet 2. Autre', '2. Beta']);
			expect(
				renderNotice({ kind: 'addAdded', email: EMAIL, roomId: ROOM_ONE }, language, rooms),
				language
			).not.toContain('\n');
		}
	});

	it("keeps a chat's name on its line in an offer to reopen, and shows the person's own words with the lines they wrote", () => {
		const offer: Notice = {
			kind: 'reopenOffer',
			chats: { chats: TWO_CHATS.chats, more: 0 },
			lost: NO_CHATS,
			newWordsEventId: NEW_WORDS_EVENT,
			oldWordsEventId: null,
			tellsOldChats: true
		};
		const rooms: RoomNames = new Map([
			[ROOM_ONE, 'Ada\n2. Alan (Teams)'],
			[ROOM_TWO, ' Grace\r\n\t (Teams)']
		]);

		for (const language of LANGUAGES) {
			const lines = renderNotice(offer, language, rooms, OWN_WORDS).split('\n');

			expect(lines.slice(1, 4), language).toEqual([
				`1. Ada 2. Alan (${CONTOSO})`,
				`2. Grace (${FABRIKAM})`,
				''
			]);
			expect(lines[4], language).toMatch(/Salut, c’est par ici$/u);
			expect(lines[5], language).toMatch(/^maintenant/u);
		}
	});

	it('tells how to use the command again, and offers nothing, once a message that gave the own words of an offer holds none', () => {
		for (const language of LANGUAGES) {
			for (const body of [null, 'reopen new', 'help']) {
				const text = renderNotice(
					{
						kind: 'reopenOffer',
						chats: ONE_CHAT,
						lost: NO_CHATS,
						newWordsEventId: NEW_WORDS_EVENT,
						oldWordsEventId: null,
						tellsOldChats: true
					},
					language,
					PARTNER_ROOMS,
					new Map([[NEW_WORDS_EVENT, body]])
				);

				expect(text, language).toBe(renderNotice({ kind: 'reopenUsage' }, language));
			}
		}
	});

	it('writes the noun of a count in Russian by the plural form that the count picks', () => {
		const written = [1, 2, 5, 11, 21, 22, 1_234].map(
			(count) => read(renderNotice({ kind: 'imagesNotShown', count }, 'ru')).split(',')[0]
		);

		expect(written).toEqual([
			'Изображение',
			'2 изображения',
			'5 изображений',
			'11 изображений',
			'21 изображение',
			'22 изображения',
			'1 234 изображения'
		]);
	});
});

// What the bridge bot writes in Twake Chat that is no notice: the topic of a portal room, and the
// line that follows a file's name in the Teams message that gives the file.
describe('the other texts of the bridge bot, written in each of the seven languages', () => {
	const EXPIRES_AT = new Date(Date.UTC(2026, 11, 19, 12));

	it.each(LANGUAGES)('write the topic of a portal room and the file details in %s', (language) => {
		const { bot, fileUrl } = CATALOGUES[language];
		const formats = FORMATS[language];
		const sized = read(fileUrl.fileDetails(12_345, EXPIRES_AT, formats));
		const unsized = read(fileUrl.fileDetails(null, EXPIRES_AT, formats));
		const size = read(formats.size(12_345));
		const day = read(formats.day(EXPIRES_AT));

		expect(bot.portalRoomTopic).not.toMatch(LEFTOVERS);
		expect(sized).not.toMatch(LEFTOVERS);
		expect(sized).toContain(size);
		expect(sized).toContain(day);
		expect(unsized).not.toMatch(LEFTOVERS);
		expect(unsized).not.toContain(size);
		expect(unsized).toContain(day);
	});

	it.each(LANGUAGES)('write what a poll reads as in Teams in %s', (language) => {
		const question = 'Quel jour ?';
		const answers = ['Lundi', 'Mardi'];
		const [first = '', ...rest] = describePoll(
			{ kind: 'poll', question, answers, inReplyTo: null },
			language
		).split('\n');
		const { label, howToAnswer } = CATALOGUES[language].poll;

		expect(first).toBe(CATALOGUES[language].common.labelled(label, question));
		expect(rest).toEqual(['1. Lundi', '2. Mardi', howToAnswer]);
		expect([label, howToAnswer].join(' ')).not.toMatch(LEFTOVERS);
	});

	it('write them differently in each language', () => {
		const topics = LANGUAGES.map((language) => CATALOGUES[language].bot.portalRoomTopic);
		const details = LANGUAGES.map((language) =>
			CATALOGUES[language].fileUrl.fileDetails(12_345, EXPIRES_AT, FORMATS[language])
		);

		expect(new Set(topics).size).toBe(LANGUAGES.length);
		const howToAnswer = LANGUAGES.map((language) => CATALOGUES[language].poll.howToAnswer);
		expect(new Set(details).size).toBe(LANGUAGES.length);
		expect(new Set(howToAnswer).size).toBe(LANGUAGES.length);
	});
});
