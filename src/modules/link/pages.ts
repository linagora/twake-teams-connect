import { CATALOGUES } from '../../i18n/catalogue.js';
import type { Language } from '../../i18n/languages.js';
import { makePage, type Page } from '../../infra/pages.js';

// What the callback did with a sign-in. credentials rejected: Microsoft rejected the bridge's own
// credentials, which the user's sign-in cannot mend.
export type CallbackOutcomeKind =
	| 'linked'
	| 'expired'
	| 'not completed'
	| 'not on allowlist'
	| 'not confirmed'
	| 'credentials rejected'
	| 'other tenant'
	| 'other account'
	| 'already linked';

export function describeUnknownSignInUrl(language: Language): Page {
	return makePage(language, 404, CATALOGUES[language].signIn.unknownUrl);
}

export function describeSignInFailed(language: Language): Page {
	return makePage(language, 500, CATALOGUES[language].signIn.failed);
}

// A sign-in URL of an account the homeserver does not let the bridge act as opens no sign-in: a
// message the user writes in Teams could not show under their own Matrix account. The URL stays
// valid for once the bridge admin has finished.
export function describeNoDoublePuppet(language: Language): Page {
	return makePage(language, 403, CATALOGUES[language].signIn.noDoublePuppet);
}

// A sign-in URL whose tenant is linked opens no sign-in.
export function describeLinkedUrl(language: Language, tenantName: string): Page {
	return makePage(language, 409, CATALOGUES[language].signIn.linkedUrl(tenantName));
}

// The entry may hold the wrong address, as when a tenant invited a guest account at another one than
// the person's Twake address: the page names the account that signed in, for the person's
// organization admin to set as the entry's address, after which the sign-in URL they hold links it.
export function describeOtherAccount(language: Language, accountEmail: string): Page {
	return makePage(language, 403, CATALOGUES[language].signIn.otherAccount(accountEmail));
}

export function describeCallbackOutcome(
	language: Language,
	kind: Exclude<CallbackOutcomeKind, 'other account'>,
	tenantName: string | null,
	twakeChatUrl: string
): Page {
	const text = CATALOGUES[language].signIn;
	const tenant = tenantName ?? '';
	switch (kind) {
		case 'linked':
			return makePage(language, 200, text.linked(tenant), twakeChatUrl);
		case 'expired':
			return makePage(language, 400, text.expired);
		case 'not completed':
			return makePage(language, 400, text.notCompleted(tenant));
		case 'not on allowlist':
			return makePage(language, 403, text.notOnAllowlist);
		case 'not confirmed':
			return makePage(language, 502, text.notConfirmed(tenant));
		// The bridge admin, whom the alert tells, mends the credentials: a sign-in made at once
		// would meet the same rejection.
		case 'credentials rejected':
			return describeSignInFailed(language);
		case 'other tenant':
			return makePage(language, 403, text.otherTenant(tenant));
		case 'already linked':
			return makePage(language, 409, text.alreadyLinked(tenant), twakeChatUrl);
	}
}
