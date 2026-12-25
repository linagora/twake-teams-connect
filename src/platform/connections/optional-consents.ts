// The optional permissions of the LINAGORA app's tenant-wide grant, which a tenant admin gives by ticking a
// box on the page of a connection URL or of an update URL, and the platform records for the tenant (#389,
// docs/decisions.md, 2026-12-25). The bridge works without them: the files that messages attach show by
// their names, and the ghosts of the Teams people show a letter. Each is a word, which the page's boxes, the
// leg of a session, the record and the answers all use, and the one permission of Microsoft Graph that
// it adds to the grant; a word that is not in this list is nobody's choice, and no scope name that a
// browser sends is ever taken as it comes.
//
// The edits and deletions made in Twake Chat (`Chat.ReadWrite`) join this list with their own word, in the
// change that carries them to Teams (#404), since a box for a permission that the bridge does not use yet
// would ask a tenant admin for nothing: the catalogues are typed by it, so that the compiler asks for the
// texts of the box.
export const OPTIONAL_CONSENTS = ['files', 'photos'] as const;
export type OptionalConsent = (typeof OPTIONAL_CONSENTS)[number];

// The permission each word adds to the grant. `Files.Read.All` is the one that FILE_SCOPES asks a refresh
// for, and `User.ReadBasic.All` the one of PHOTO_SCOPES (src/product/port.ts): the bridge asks for each
// apart, and Microsoft gives it where the tenant consented.
export const OPTIONAL_CONSENT_SCOPES: Readonly<Record<OptionalConsent, string>> = {
	files: 'Files.Read.All',
	photos: 'User.ReadBasic.All'
};

// The words, in the list's order and once each, of the permissions that a grant holds.
export function listConsentsHeld(scopes: readonly string[]): OptionalConsent[] {
	return OPTIONAL_CONSENTS.filter((word) => scopes.includes(OPTIONAL_CONSENT_SCOPES[word]));
}

// The permissions that the words add to the grant.
export function listConsentScopes(words: readonly OptionalConsent[]): string[] {
	return words.map((word) => OPTIONAL_CONSENT_SCOPES[word]);
}

// The words that a record or a request names, which this build knows, in the list's order and once each:
// a word that a later build adds, or that nobody offers, is none of its business.
export function readConsentWords(words: readonly string[]): OptionalConsent[] {
	return OPTIONAL_CONSENTS.filter((word) => words.includes(word));
}
