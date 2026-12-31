import type { LinkBreakReason, LinkKind } from '../notices.js';
import type { OptionalConsent } from '../platform/connections/optional-consents.js';
import type { OnboardingScope } from '../platform/connections/setup-microsoft.js';
import type { EntraRole } from '../platform/connections/roles.js';
import type { InvitationRefusal } from '../platform/connections/setups.js';
import type { BridgeProgress } from '../platform/connections/tenants.js';
import type {
	ConnectionFailure,
	ConnectionRole,
	LeftReason,
	SetupStep
} from '../platform/schema.js';
import type { SIGN_IN_SCOPES } from '../product/port.js';
import { GERMAN } from './catalogues/de.js';
import { ENGLISH } from './catalogues/en.js';
import { SPANISH } from './catalogues/es.js';
import { FRENCH } from './catalogues/fr.js';
import { ITALIAN } from './catalogues/it.js';
import { RUSSIAN } from './catalogues/ru.js';
import { VIETNAMESE } from './catalogues/vi.js';
import type { Formats } from './formats.js';
import type { Language } from './languages.js';

// The words of the pages of the bridge and of the platform, one catalogue per language, all of the
// one shape below. The shape is typed once: a language that lacks a text another has, or has one
// more, does not compile, so `npm run check` fails. A text that holds a date, a size, a list or a
// count takes the language's Formats as its last parameter, so that no text calls Intl itself.
// docs/languages.md says how to add a text and a language.

// The title is the page's heading as well as its title.
export interface PageText {
	readonly title: string;
	readonly message: string;
}

export interface CommonTexts {
	readonly backToTwakeChat: string;
	// A label and its value, with the language's own punctuation between them: French puts a space before
	// the colon, which a page's template cannot know. Both arrive escaped, as the page writes them.
	readonly labelled: (label: string, value: string) => string;
}

type SignInScope = (typeof SIGN_IN_SCOPES)[number];

// What the connection pages say of the tenant setup, which the platform makes in the tenant admin's
// session where its settings name the onboarding app: the permissions of both apps, what the session
// does, the way by hand for a tenant admin who declines, and what was done.
// What the page that follows a session says while the setup runs and once it ended: its steps, one
// by one, the people it left and why, and what to do where the platform stopped.
export interface ConnectionSetupProgressTexts {
	// The page's title while the setup runs: once it ended, the page's title says the tenant is
	// connected, or, where a step was left, that the setup is to finish, or that it stopped, where the
	// organization removed its bridge.
	readonly title: string;
	readonly unfinishedTitle: string;
	readonly stoppedTitle: string;
	// The steps, by their names, that a session left as the session before it had, for the same reason:
	// without this sentence its page would read as the page of the session before, as if nothing had run. The
	// second one follows it where the page names the roles that one of these steps needs.
	readonly leftAgain: (steps: readonly string[]) => string;
	readonly leftAgainRole: string;
	readonly running: string;
	readonly stepsTitle: string;
	readonly steps: Readonly<Record<SetupStep, string>>;
	// A step of the invitations or of the assignments that no entry of the allowlist gave a person to do
	// for is done, and did nothing: the page says that nobody was there, and not that it was done.
	readonly states: Readonly<Record<'waiting' | 'running' | 'done' | 'nobody' | 'left', string>>;
	// How many guest accounts the session invited, and how many of the accounts it assigned, of the people
	// of the allowlist whose entry names the tenant.
	readonly invited: (count: number) => string;
	readonly assigned: (count: number, named: number) => string;
	// How many assignments the session removed for the people who left, and how many accounts of people who
	// left it kept assigned for now, whether because another organization's allowlist still names the account
	// or because the person's account at a new address is not assigned yet: the page of the session says
	// it, to the tenant admin, and names no organization.
	readonly unassigned: (count: number) => string;
	readonly kept: (count: number) => string;
	// How many guest accounts the session deleted, which the tenant admin ticked, and how many of those it
	// listed stay: where another organization's allowlist still names one, where its person came back, or
	// where its assignment was not removed.
	readonly deleted: (count: number) => string;
	readonly guestsKept: (count: number) => string;
	// The optional permissions that the app holds in the tenant by the platform's record, once the session
	// is over, as a list of their short names.
	readonly optionalHeld: (list: string) => string;
	// The others, by the same record: what a box left unticked did not give, and how to give it later.
	readonly optionalMissing: (list: string) => string;
	readonly peopleTitle: string;
	readonly peopleIntro: string;
	readonly peopleReasons: Readonly<Record<LeftReason, string>>;
	// What comes after a session that found no entry of the allowlist naming the tenant: nothing to do for
	// now, then the update URL that the organization sends once it has added people, whose session assigns
	// their accounts, after the invitation of a guest account in a partner tenant. Until then the app, which
	// requires assignment, lets in only the tenant's Global Administrators and the accounts assigned to it
	// already, by the tenant admin's own hand for example. The steps by hand, which each person added takes
	// where there is no update URL, come under a title of their own.
	readonly nextTitle: string;
	readonly nobody: Readonly<Record<ConnectionRole, string>>;
	readonly nobodyUntilThen: string;
	readonly nextByHandTitle: string;
	readonly nextByHandIntro: string;
	// Why Microsoft refused to invite the guest accounts, naming the setting of the tenant that its answer
	// points to where it does, and the settings that usually refuse an invitation where it does not.
	readonly refusals: Readonly<Record<InvitationRefusal, string>>;
	// The Entra roles that a step left may ask of the account, by their names in the language, with the
	// English name beside, since an admin may run the Microsoft Entra admin center in English.
	readonly roleNames: Readonly<Record<EntraRole, string>>;
	// The roles that each step left needs, where Microsoft refused it as it does when the account lacks one:
	// the page does not say that the account lacks it, which it cannot tell from a setting of the tenant.
	// Then where the Entra admin center takes one, and who can add it. The title is for a page that has no
	// update URL to finish with any more.
	readonly rolesTitle: string;
	readonly rolesIntro: string;
	readonly rolesWhere: string;
	// The update URL that finishes an incomplete setup. Where a role would mend a step, the page says in
	// order to add it, to wait, and to open the URL with the same account: a session opened sooner stops at
	// the same step. Elsewhere it says to open the URL once the cause is mended. Then what the URL is worth,
	// and who else may open it, since one of those roles alone cannot consent to the onboarding app.
	readonly finishTitle: string;
	readonly finishWait: string;
	readonly finishOpen: string;
	readonly finishOnceMended: string;
	readonly finishTerms: (expiresAt: Date, formats: Formats) => string;
	readonly finishWho: string;
	// The title of the steps by hand on a page that gives the update URL: another way, and not what is left.
	readonly finishByHandTitle: string;
	// The platform stopped before the setup ended.
	readonly interrupted: string;
	// The organization removed its bridge before the setup ended, so that the platform stopped.
	readonly bridgeRemoved: string;
	// The page of a setup that is not for this browser, or that is no more: the same for both, so that
	// it tells nothing of the tenant to a browser that did not start the setup.
	readonly elsewhereTitle: string;
	readonly elsewhereMessage: string;
}

export interface ConnectionSetupTexts {
	readonly title: string;
	readonly intro: string;
	// What the session also does in the organization's home tenant: the assignments.
	readonly homeIntro: string;
	// What it also does in a partner tenant: the guest accounts, their assignments, and the Entra roles
	// that an invitation takes where the tenant restricts them.
	readonly partnerIntro: string;
	// What it does for the people whom the organization chose with the URL, listed after it, in a tenant of
	// each role.
	readonly peopleIntro: Readonly<Record<ConnectionRole, string>>;
	// The Entra roles whose holder may open the session, and that it needs no Teams licence.
	readonly roles: string;
	readonly onboardingTitle: string;
	readonly onboardingIntro: string;
	readonly onboardingPermissions: Readonly<Record<OnboardingScope, string>>;
	readonly grantTitle: string;
	readonly grantIntro: string;
	// A tuple, so that a language with a step more or fewer does not compile.
	readonly next: readonly [string, string, string];
	readonly byHand: string;
	readonly byHandLabel: string;
	// The onboarding app did not get the consent. The tenant admin declined it, or Microsoft's page asked
	// for an admin's approval, as it does of an account without the role, and the way back from that page is
	// a refusal too: `missingRole` goes before `roles`, on the page of an update URL as well.
	readonly declinedMessage: string;
	readonly missingRole: string;
	readonly declinedByHand: string;
	readonly declinedLabel: string;
	readonly done: string;
	// What the tenant admin does where the session stopped at a step.
	readonly incomplete: Readonly<Record<SetupStep, string>>;
	readonly progress: ConnectionSetupProgressTexts;
}

// What the page of an update URL says, which a tenant admin opens to apply the changes waiting in a
// tenant that is connected already: the changes before the sign-in, why Microsoft shows the onboarding
// app's consent page again, and how the session ends. The rest of the session's pages are the setup's.
export interface ConnectionUpdateTexts {
	readonly title: string;
	readonly intro: (organization: string, rolePhrase: string) => string;
	readonly changesTitle: string;
	// What the session does for the people listed after it, in a tenant of each role.
	readonly changesIntro: Readonly<Record<ConnectionRole, string>>;
	// What the session does for the accounts listed after it: it removes their assignments, as the people
	// left the tenant, and keeps an account assigned where its person's new account is not ready yet.
	readonly leftIntro: string;
	// The box that has the session delete the guest accounts that the setup made for the people who left, in
	// a partner tenant that holds some: its title, what the accounts listed after it are, the label of the box,
	// what it changes (Teams' "Unknown User", the 30 days Microsoft keeps a deleted account, the roles that
	// the deletion takes and the permission that the sign-in then asks), what an unticked box leaves, what
	// the session leaves of the other accounts that the page lists above the box, and the sentence that a
	// list changed while the page was open adds above the list.
	readonly deleteTitle: string;
	readonly deleteIntro: string;
	readonly deleteLabel: string;
	readonly deleteNote: string;
	readonly deleteUnticked: string;
	readonly deleteOthers: string;
	readonly deleteChanged: string;
	// The same, where the list is empty now and the box is gone: the page shows no box, so that its sentence
	// stands above the button, and says why the person finds no box any more.
	readonly deleteGone: string;
	// What the page adds after either of those two where it still has a box of the optional permissions: no
	// box is ticked now, since the page that comes back holds each one unticked.
	readonly ticksCleared: string;
	// No person waits: the session only checks the tenant.
	readonly noChanges: string;
	readonly againTitle: string;
	readonly again: string;
	// What the session does once the tenant admin is signed in, in place of a first session's.
	readonly apply: string;
	readonly validity: (expiresAt: Date, formats: Formats) => string;
	// What the page that ends the session says where every step was done.
	readonly done: string;
}

// The failures that an update URL words apart from a connection URL's, whose words say that no tenant
// is connected, or that the URL connects one: false of a tenant that is connected already. The failures
// that no connection URL meets, `setup running` and `no tenant setup`, have the one text, and so have an
// unknown URL and an expired step, which say nothing of the kind of their URL.
export const UPDATE_FAILURES = [
	'used',
	'expired',
	'revoked',
	'other browser',
	'bridge unavailable',
	'consent refused',
	'sign-in refused',
	'other tenant',
	'credentials rejected',
	'microsoft unavailable'
] as const;
export type UpdateFailure = (typeof UPDATE_FAILURES)[number];

// The optional permissions of the LINAGORA app's grant, which the page of a connection URL and the page of an
// update URL offer as unticked boxes (#389): the section's title and intro, what ticking one makes the
// session ask for (on an update page, where the session did not ask for it already), what an unticked box
// leaves, the line that names those already recorded as given, and, for each permission, its label, its
// short name in a list and what it lets the bridge do and what it does not without it. The list of the
// permissions is one constant, which types this: a permission added to it asks for its texts here.
export interface OptionalConsentTexts {
	readonly title: string;
	readonly intro: string;
	readonly grantNote: string;
	readonly unticked: string;
	readonly given: (list: string) => string;
	readonly consents: Readonly<
		Record<
			OptionalConsent,
			{ readonly label: string; readonly name: string; readonly text: string }
		>
	>;
}

// The pages a tenant admin meets when a connection URL opens, and after. The steps are those of
// docs/setup-m365.md, in the words of the Microsoft Entra admin center's own pages in the language
// (docs/research/2026-12-21-entra-labels-in-seven-languages.md): a label that the language's
// admin center shows is followed by the English one in brackets, since an admin may run the center
// in English.
export interface ConnectionTexts {
	readonly connectTitle: string;
	// The organization asks for a tenant in a role, whose phrase follows.
	readonly connectIntro: (organization: string, rolePhrase: string) => string;
	readonly rolePhrase: Readonly<Record<ConnectionRole, string>>;
	readonly roleExplanation: Readonly<Record<ConnectionRole, string>>;
	readonly permissionsTitle: string;
	readonly permissionsIntro: string;
	readonly permissions: Readonly<Record<SignInScope, string>>;
	readonly nextTitle: string;
	// A tuple, so that a language with a step more or fewer does not compile.
	readonly next: readonly [string, string, string];
	// Where the tenant is set up by hand, before the connection and after it: whose accounts the steps left
	// are for, the people listed after it, whom the organization chose with the URL.
	readonly peopleByHand: string;
	readonly continueLabel: string;
	readonly validity: (expiresAt: Date, formats: Formats) => string;
	readonly connectedTitle: string;
	readonly connectedIntro: (tenant: string, organization: string, rolePhrase: string) => string;
	readonly progress: Readonly<Record<BridgeProgress, string>>;
	readonly leftTitle: string;
	readonly leftIntro: string;
	readonly requireAssignmentStep: string;
	readonly assignStep: string;
	readonly inviteStep: string;
	readonly assignGuestsStep: string;
	readonly script: (appId: string) => string;
	readonly optional: OptionalConsentTexts;
	readonly setup: ConnectionSetupTexts;
	readonly update: ConnectionUpdateTexts;
	readonly failures: Readonly<Record<ConnectionFailure, PageText>>;
	// The words of the failures that an update URL says differently, which `failures` holds for a
	// connection URL.
	readonly updateFailures: Readonly<Record<UpdateFailure, PageText>>;
}

// The pages of a sign-in URL and of its callback, which the bridge serves to a person who links a
// Teams account.
export interface SignInTexts {
	readonly unknownUrl: PageText;
	// The bridge could not take the sign-in, and says to open its URL again.
	readonly failed: PageText;
	// The homeserver does not yet let the bridge act as the person's account.
	readonly noDoublePuppet: PageText;
	readonly linkedUrl: (tenant: string) => PageText;
	// The account that signed in is not the one the allowlist expects.
	readonly otherAccount: (accountEmail: string) => PageText;
	readonly linked: (tenant: string) => PageText;
	readonly expired: PageText;
	readonly notCompleted: (tenant: string) => PageText;
	readonly notOnAllowlist: PageText;
	readonly notConfirmed: (tenant: string) => PageText;
	readonly otherTenant: (tenant: string) => PageText;
	readonly alreadyLinked: (tenant: string) => PageText;
}

// What a file URL says: its pages, which anyone may open, one of which answers every URL that
// serves nothing, so that it does not tell whether the URL existed, and the file details of the
// Teams message that gives the file, which the Teams users of the chat read: they are the bridge's.
export interface FileUrlTexts {
	readonly noFile: PageText;
	readonly unavailable: PageText;
	// The file details: what follows the file's name in the Teams message, its size, when the event
	// gives one, and the day the URL expires.
	readonly fileDetails: (size: number | null, expiresAt: Date, formats: Formats) => string;
}

// What a poll of Twake Chat reads as in Teams, where it crosses as a text: the word before its
// question, then, after its answers, how to give one, since nobody votes in Teams. The Teams users of
// the chat read them: they are in the bridge's language.
export interface PollTexts {
	readonly label: string;
	readonly howToAnswer: string;
}

// The pages of the platform's public listener, for a browser that reaches no bridge.
export interface PlatformTexts {
	readonly unknownCallback: PageText;
	readonly bridgeUnavailable: PageText;
}

// The lines and the columns of the CSV file of a statement, which the platform makes for Twake Pro
// and the Twake dashboard: an organization's month, and every organization's. The month itself is
// written YYYY-MM in every language, and a number as digits alone.
export interface StatementTexts {
	readonly month: string;
	readonly previousMonth: string;
	// What the previous month's line says in the first month, which has none.
	readonly noPreviousMonth: string;
	readonly organizationId: string;
	readonly domain: string;
	readonly billedInternalUsers: string;
	readonly previousBilledInternalUsers: string;
	readonly matrixAccount: string;
	readonly name: string;
	// The column that says, for each person, whether they were not billed the month before.
	readonly hasJoined: string;
	// The column that counts the people who were not billed the month before, for each organization.
	readonly joined: string;
	// The people who were billed the month before and are not this month, or their count.
	readonly left: string;
	readonly yes: string;
	readonly no: string;
	// The lines that say what may not be trusted in the file: a month that is not over, whose figures
	// may still change, domains that the control plane did not give, and names that the directory
	// did not give.
	readonly notOver: string;
	readonly noDomains: string;
	readonly noNames: string;
}

// A text that reads one way for one and another for several: the code counts, and the text does
// not, so that a language that has one form for both says it twice.
export interface OneOrSeveral {
	readonly one: string;
	readonly several: string;
}

// The links the allowlist ended, as the notice says them: the names of the tenants in the order of
// the language, once each, the number of those the bridge no longer declares, which have no name,
// and whether more than one link ended.
export interface EndedLinks {
	readonly named: readonly string[];
	readonly removed: number;
	readonly several: boolean;
}

// What limits an active link: its account cannot receive Teams messages, or is not the one of the
// address in the person's allowlist entry, whose own address otherAddress then is.
export interface LinkLimits {
	readonly receivesEvents: boolean;
	readonly otherAddress: string | null;
}

// What the bridge bot says of a person's links and of the bridge itself, in their direct chat with
// it. A tenant's name sits after a word that says what it is, so that no case or agreement depends
// on the name. A notice that holds a sign-in URL goes with it, on a line of its own.
export interface LinkingTexts {
	readonly notOnAllowlist: string;
	// A tenant's sign-in URL, on a line of its own.
	readonly signInLine: (tenant: string, url: string) => string;
	// What introduces the lines of sign-in URLs: for one tenant, or for several.
	readonly signInOffer: OneOrSeveral;
	// What Microsoft asks at a sign-in URL, on a line of its own after the lines of URLs: the account
	// of the person's organization if they have one, otherwise a code sent to their address, which
	// must receive mail, then, if Microsoft shows it, the page where a partner organization asks to
	// read their name and email address.
	readonly microsoftAsks: string;
	// The first message to a person the allowlist names: what a link lets the bridge do in their
	// name, then the sign-in offer, then what Microsoft asks at the URLs, then how long they stay
	// valid, then, where the access to some tenants is being prepared, that. A first message with no
	// URL to give is the introduction, that, and the pointer to the commands that the validity ends
	// with.
	readonly firstSignInUrls: {
		readonly introduction: string;
		readonly validity: OneOrSeveral;
		readonly help: string;
	};
	// Once the allowlist names a tenant for a person that it did not name before.
	readonly addedSignInUrls: OneOrSeveral;
	// Once the account is ready in each tenant that the bot told a person their access to was being
	// prepared: the sign-in offer of each, which follows.
	readonly readySignInUrls: OneOrSeveral;
	// The tenants whose access is being prepared, named after a word that says what they are, which
	// the bot has no sign-in URL of yet. What the bot tells once, where it promises to write again
	// with the sign-in URL once the account is ready; and what it answers to a command, where it
	// promises nothing, since the person may hold a URL of an earlier offer.
	readonly beingPrepared: {
		readonly announced: (tenants: readonly string[], formats: Formats) => string;
		readonly unavailable: (tenants: readonly string[], formats: Formats) => string;
	};
	readonly allLinked: string;
	// An active link's line says what limits it.
	readonly linkStatus: {
		readonly title: string;
		readonly none: (tenant: string) => string;
		// A tenant with no link whose access is being prepared.
		readonly preparing: (tenant: string) => string;
		readonly broken: (tenant: string, linkKind: LinkKind) => string;
		readonly active: (tenant: string, linkKind: LinkKind, limits: LinkLimits) => string;
	};
	readonly unlinked: (tenants: readonly string[]) => string;
	// Once the person's allowlist entry names another address than their link's account carries: the
	// link goes on, and how to change it for the account of the entry's address.
	readonly linkHasOtherAddress: (
		tenant: string,
		accountEmail: string,
		entryEmail: string
	) => string;
	readonly linksEndedByAllowlist: (ended: EndedLinks, formats: Formats) => string;
	// In the direct chat of each person, once the bridge is removed: the bot leaves it.
	readonly bridgeRemoved: string;
	readonly noLink: {
		readonly any: string;
		readonly tenant: (tenant: string) => string;
	};
	readonly unknownTenant: (tenants: readonly string[]) => string;
	readonly linked: (tenant: string, linkKind: LinkKind, email: string) => string;
	readonly cannotReceiveEvents: (tenant: string) => string;
	// Why the link broke, as its first line: the sign-in URL that relinks it follows.
	readonly linkBroken: Readonly<Record<LinkBreakReason, (tenant: string) => string>>;
}

// What the bridge bot answers to the chat command, and says of a person's chat with a Teams user.
// An address is the one the person gave, since a display name never waits in the database.
export interface ChatsTexts {
	readonly usage: string;
	// The addresses of a group chat's request come joined by commas.
	readonly groupOpened: (emails: string) => string;
	readonly groupUnsupported: (emails: string) => string;
	readonly groupUnknown: (emails: string) => string;
	readonly groupNoLink: string;
	// A group chat's people who all have a link: they are on Twake Chat, where they write to each
	// other. The first says so before Teams creates a chat; the second, once Teams opened one that
	// no portal room mirrors.
	readonly groupAllLinked: (emails: string) => string;
	readonly groupOpenedNoRoom: (emails: string) => string;
	readonly opened: (email: string) => string;
	readonly unsupported: (email: string) => string;
	readonly failed: (email: string) => string;
	readonly linkBroken: (email: string, tenant: string) => string;
	// The address is that of a tenant of the person's entry whose access is being prepared, where
	// they have no link yet: the chat waits for it.
	readonly beingPrepared: (email: string, tenant: string) => string;
	// The chat's portal room got encrypted, which the bridge relays no more.
	readonly encrypted: (email: string) => string;
	// In the portal room of a licensed account's 1:1, once the Teams user it is with has a 1:1 with
	// one of the person's guest accounts too: that account's tenant, and the link to that chat's
	// portal room. It names no one, since a display name never waits in the database. It speaks to the
	// whole room, so that it is in the bridge's language.
	readonly guestAccountRoom: (tenant: string, url: string) => string;
	// In the bot's direct chat with a person who invited a ghost into a room the bridge did not
	// create, which the ghost declines.
	readonly ghostInviteDeclined: string;
}

// What the bridge bot answers to the add command, and asks when the internal user is in several
// groups, which is what Twake Chat calls the portal room of a Teams group chat (#436). An address is
// the one the person gave, and a group is named by its room's name, which the outbox reads when it
// sends the notice, never kept in the database.
export interface AddTexts {
	readonly usage: string;
	readonly noGroup: string;
	// The question's first line, with the address and the minutes the question waits for its number,
	// as digits; each group follows on a line of its own, numbered, which the code writes.
	readonly whichGroup: (email: string, minutes: number, formats: Formats) => string;
	// The line of a group whose room has no name, or whose name the bridge could not read.
	readonly unnamedGroup: string;
	// What follows the name of a group that shares it with another of the question, to tell them
	// apart: the day its room opened.
	readonly openedOn: (day: string) => string;
	// A number that no group of the question bears, which holds as many groups as the count says.
	readonly wrongNumber: (count: number, formats: Formats) => string;
	// The number names a group whose room is no longer one the bridge relays.
	readonly groupGone: string;
	// The group is named, or null when its room has no name.
	readonly added: (email: string, group: string | null) => string;
	readonly already: (email: string, group: string | null) => string;
	// No link of the person reaches the address. UNSUPPORTED from Teams, which finds no one at the
	// address or does not let the account add them, is told apart from a failure, which may pass.
	readonly unreachable: (email: string) => string;
	readonly unsupported: (email: string) => string;
	readonly failed: (email: string) => string;
	readonly linkBroken: (email: string) => string;
}

// What the bridge bot answers to the reopen command, which reopens the 1:1 chats of a person's
// licensed account through their guest accounts, and the messages it writes in their name unless they
// give their own (#591). A chat is named by the person it is with, whose name the outbox reads when it
// sends the notice, never kept in the database, and by that person's tenant.
export interface ReopeningsTexts {
	readonly usage: (maxLength: number, formats: Formats) => string;
	readonly nothing: string;
	// The offer, in the order its lines come. The chats follow the first, numbered, one to a line,
	// which the code writes; the answers follow the one that says that nothing left yet.
	readonly offer: {
		readonly chats: (count: number, formats: Formats) => string;
		// How many more chats the next offer lists.
		readonly later: (count: number, formats: Formats) => string;
		// The message in the person's name in the new chat, then in the old one, or that the old one gets
		// none, since the link of the licensed account is broken.
		readonly newMessage: (message: string) => string;
		readonly oldMessage: (message: string) => string;
		readonly noOldMessage: string;
		readonly nothingSent: (minutes: number, formats: Formats) => string;
		readonly yes: OneOrSeveral;
		readonly some: string;
		readonly newWords: string;
		readonly oldWords: string;
		readonly groups: string;
	};
	// The chats that no guest account of the person reaches.
	readonly lost: (chats: readonly string[], formats: Formats) => string;
	// A number that no chat of the offer bears, which lists as many as the count says.
	readonly wrongNumber: (count: number, formats: Formats) => string;
	readonly started: (count: number, formats: Formats) => string;
	readonly running: (left: number, formats: Formats) => string;
	readonly done: {
		readonly reopened: (count: number, formats: Formats) => string;
		readonly none: string;
		// The chats whose first message did not reach Teams, or may not have: the person there sees the
		// chat once it holds a message.
		readonly notTold: (chats: readonly string[], formats: Formats) => string;
		readonly notOpened: (chats: readonly string[], formats: Formats) => string;
	};
	// A chat whose room has no name, or whose name the bridge could not read.
	readonly unnamedChat: string;
	// The end of a list that names only some of the chats.
	readonly others: (count: number, formats: Formats) => string;
	readonly messages: {
		readonly inNewChat: string;
		readonly inOldChat: string;
	};
}

// What the bridge bot says of a message of a portal room that did not cross, in reply to it, or
// after what crossed of a Teams message. A Teams user's message is never quoted: the notices name
// a file and count images, and nothing else of what a message holds.
export interface MessagesTexts {
	// In reply to a message of a portal room that did not reach Teams, or may have.
	readonly failed: string;
	readonly unsupported: string;
	readonly unknown: string;
	// In reply to a message none of the sender's links sent, while one was broken. A group's other
	// members read it: it names no tenant, and points to the sign-in URL, a secret of the bridge
	// bot's direct chat with the sender, without carrying it.
	readonly linkBroken: string;
	// The same in the room of a licensed account's 1:1, when the person has a 1:1 with the same Teams
	// user through a guest account whose link still serves: the link to that chat's portal room.
	readonly linkBrokenBesideGuest: (url: string) => string;
	// In reply to an image larger than the bridge sends to Teams, in megabytes, while the bridge
	// admin turned file URLs off.
	readonly imageTooLarge: (maxMegabytes: number) => string;
	// In reply to a file, a video or a sound, while the bridge admin turned file URLs off.
	readonly fileNotSent: string;
	// In reply to a person's reaction that did not reach Teams, or that Teams did not take back.
	readonly reactionNotSent: string;
	readonly reactionNotTakenBack: string;
	// After what crossed of a Teams message, or alone when nothing did: to the whole room, in the
	// bridge's language.
	readonly imagesNotShown: (count: number, formats: Formats) => string;
	readonly filesNotShown: (names: readonly string[], formats: Formats) => string;
	readonly attachmentsNotShown: string;
	// In reply to a Teams message longer than an event of a room may be, whose beginning is shown.
	readonly textCut: string;
	// In reply to a message the bridge sent to Teams, which an internal user edited or deleted in
	// Twake Chat, or to a message of a type the bridge does not carry.
	readonly editNotSent: string;
	readonly deletionNotSent: string;
	// In reply to a message that an internal user edited or deleted in Twake Chat once the bridge no
	// longer held its ids: it cannot tell whether the message ever reached Teams.
	readonly changeTooOld: string;
	readonly notSent: string;
	// In reply to a message of a portal room that the bridge no longer knows, since its database was
	// restored from a backup taken before the room opened: the chat has another room, or gets one with
	// the next message that Teams sends.
	readonly roomForgotten: string;
	// In reply to a Teams message whose writer edited it in a way the portal room cannot show: to the
	// whole room, in the bridge's language.
	readonly editNotShown: string;
	// To the person who invited into a group's portal room someone the room cannot take, which the
	// bridge revoked, and to the one whose invite or removal Teams did not carry out: the invite is
	// revoked, or the member comes back. Unsupported when Teams refused the change, failed otherwise.
	// The first names the add command and the direct chat to type it in, since the person reads it in
	// the group's room, whose messages go to Teams.
	readonly inviteRevokedGroup: string;
	readonly memberAdditionUnsupported: string;
	readonly memberAdditionFailed: string;
	readonly memberRemovalUnsupported: string;
	readonly memberRemovalFailed: string;
}

// What the bridge bot writes to the whole of a portal room, whose members may each read another
// language, so that it is the bridge's. Two texts of the groups above speak to the room too, and
// say so: the pointer to a guest account's room, and what follows a Teams message that did not
// cross whole.
export interface RoomsTexts {
	// A portal room's first message, before its history: what does not cross. The second is for a
	// room opened where the tenant consented to the bridge editing and deleting in Teams, from which
	// the edits and deletions made in Twake Chat cross.
	readonly openingNotice: string;
	readonly openingNoticeEditsCross: string;
	// Once the bridge revoked an invite into a portal room that it did not send.
	readonly inviteRevoked: string;
	// Once the bridge found a portal room encrypted, after which it relays the room no more.
	readonly encrypted: string;
	// In each portal room of a bridge that is being removed, before the bridge bot and the ghosts
	// leave it: the room stays with its history, and no longer crosses.
	readonly unbridged: string;
	// In a portal room that closes because no internal user with a link is left in its chat, before
	// the bridge bot and the ghosts leave it: the same, and what to do to have the chat again by
	// linking again, since the links of its internal users ended.
	readonly closed: string;
	// The same room closing because Teams removed its last linked internal users from the chat: their
	// links stand, so that they ask someone in the chat to add them again, or open another chat.
	readonly closedAfterRemoval: string;
}

// What the bridge bot writes in Twake Chat, in its direct chats and in the portal rooms. The
// commands keep their English names in every language: a text names them as the person types them.
export interface BotTexts {
	// What a client shows under the name of every portal room.
	readonly portalRoomTopic: string;
	// The commands, one line each after the title, as a tuple, so that a language that lacks one does
	// not compile.
	readonly help: readonly [
		title: string,
		link: string,
		unlink: string,
		status: string,
		chat: string,
		add: string,
		reopen: string,
		help: string
	];
	readonly unknownCommand: string;
	// In the unencrypted direct chat that the bot opened for a person whose own was encrypted.
	readonly unencryptedDirectChat: string;
	readonly linking: LinkingTexts;
	readonly chats: ChatsTexts;
	readonly adds: AddTexts;
	readonly reopenings: ReopeningsTexts;
	readonly messages: MessagesTexts;
	readonly rooms: RoomsTexts;
}

export interface Catalogue {
	readonly common: CommonTexts;
	readonly connection: ConnectionTexts;
	readonly signIn: SignInTexts;
	readonly fileUrl: FileUrlTexts;
	readonly poll: PollTexts;
	readonly platform: PlatformTexts;
	readonly statements: StatementTexts;
	readonly bot: BotTexts;
}

export const CATALOGUES: Readonly<Record<Language, Catalogue>> = {
	de: GERMAN,
	en: ENGLISH,
	es: SPANISH,
	fr: FRENCH,
	it: ITALIAN,
	ru: RUSSIAN,
	vi: VIETNAMESE
};
