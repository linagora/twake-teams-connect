import type { BridgeProgress } from '../platform/connections/tenants.js';
import type { ConnectionFailure, ConnectionRole } from '../platform/schema.js';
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
}

type SignInScope = (typeof SIGN_IN_SCOPES)[number];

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
	readonly teamStep: string;
	readonly assignGuestsStep: string;
	readonly script: (appId: string) => string;
	readonly failures: Readonly<Record<ConnectionFailure, PageText>>;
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

// The pages of a file URL, which anyone may open: one answers every URL that serves nothing, so
// that it does not tell whether the URL existed.
export interface FileUrlTexts {
	readonly noFile: PageText;
	readonly unavailable: PageText;
}

// The pages of the platform's public listener, for a browser that reaches no bridge.
export interface PlatformTexts {
	readonly unknownCallback: PageText;
	readonly bridgeUnavailable: PageText;
}

export interface Catalogue {
	readonly common: CommonTexts;
	readonly connection: ConnectionTexts;
	readonly signIn: SignInTexts;
	readonly fileUrl: FileUrlTexts;
	readonly platform: PlatformTexts;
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
