// The optional permissions of the LINAGORA app's tenant-wide grant, which a tenant admin gives by ticking a
// box on the page of a connection URL or of an update URL, and the platform records for the tenant (#389,
// docs/decisions.md, 2026-12-25). The bridge works without them: the files that messages attach show by
// their names, the ghosts of the Teams people show a letter, and the edits and deletions made in Twake Chat
// stay in Twake Chat, which its bot tells their author. Each is a word, which the page's boxes, the leg of
// a session, the record and the answers all use, and the one permission of Microsoft Graph that it adds to
// the grant; a word that is not in this list is nobody's choice, and no scope name that a browser sends is
// ever taken as it comes.
//
// The edits and deletions made in Twake Chat (`Chat.ReadWrite`) came last, with the change that carries
// them to Teams (#404), since a box for a permission that the bridge did not use yet would have asked a
// tenant admin for nothing. `readConsentWords` leaves out a word that this build does not know, such as one
// that a later build adds: a platform rolled back to an earlier build loses nothing, since the grant keeps
// the permission and the next session of a build that knows the word records it again.
export const OPTIONAL_CONSENTS = ['files', 'photos', 'edits'] as const;
export type OptionalConsent = (typeof OPTIONAL_CONSENTS)[number];

// The permission each word adds to the grant. `Files.Read.All` is the one that FILE_SCOPES asks a refresh
// for, `User.ReadBasic.All` the one of PHOTO_SCOPES, and `Chat.ReadWrite` the one of EDIT_SCOPES
// (src/product/port.ts): the bridge asks for each apart, and Microsoft gives it where the tenant consented.
export const OPTIONAL_CONSENT_SCOPES: Readonly<Record<OptionalConsent, string>> = {
	files: 'Files.Read.All',
	photos: 'User.ReadBasic.All',
	edits: 'Chat.ReadWrite'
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
