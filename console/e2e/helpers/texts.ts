// The console's words as each language says them, written out here rather than read from the
// console's dictionaries, so that a journey fails on a wording nobody meant to change.
export const LOCALES = ['en', 'fr'] as const;
export type Locale = (typeof LOCALES)[number];

export interface Texts {
	// The browser's language tag that asks for it.
	readonly tag: string;
	readonly homeTitle: (name: string) => string;
	readonly homeRole: string;
	readonly homeWindowTitle: string;
	readonly noRoleTitle: string;
	readonly noRoleMessage: (email: string) => string;
	readonly noRoleWindowTitle: string;
	readonly skipLink: string;
	readonly notFoundTitle: string;
	readonly signInFailedTitle: string;
	readonly signInFailedWindowTitle: string;
	readonly sessionEndedTitle: string;
	readonly sessionEndedWindowTitle: string;
	readonly unavailableTitle: string;
	readonly unavailableWindowTitle: string;
}

export const TEXTS: Readonly<Record<Locale, Texts>> = {
	en: {
		tag: 'en-US',
		homeTitle: (name) => `Welcome, ${name}`,
		homeRole: 'Your role: Platform admin',
		homeWindowTitle: 'Home - Twake Teams Connect',
		noRoleTitle: "This console is for the organizations' admins",
		noRoleMessage: (email) =>
			`The account ${email} administers no organization, and is no platform admin. If you administer an organization of Twake Workplace, ask LINAGORA to look at your account.`,
		noRoleWindowTitle: 'No role - Twake Teams Connect',
		skipLink: 'Skip to the content',
		notFoundTitle: 'This page does not exist',
		signInFailedTitle: 'The sign-in did not work',
		signInFailedWindowTitle: 'Sign-in failed - Twake Teams Connect',
		sessionEndedTitle: 'Your session has ended',
		sessionEndedWindowTitle: 'Session ended - Twake Teams Connect',
		unavailableTitle: 'The platform does not answer',
		unavailableWindowTitle: 'Platform unavailable - Twake Teams Connect'
	},
	fr: {
		tag: 'fr-FR',
		homeTitle: (name) => `Bienvenue, ${name}`,
		homeRole: 'Votre rôle : Administrateur de la plateforme',
		homeWindowTitle: 'Accueil - Twake Teams Connect',
		noRoleTitle: 'Cette console est réservée aux administrateurs des organisations',
		noRoleMessage: (email) =>
			`Le compte ${email} n’administre aucune organisation et n’est pas administrateur de la plateforme. Si vous administrez une organisation de Twake Workplace, demandez à LINAGORA d’examiner votre compte.`,
		noRoleWindowTitle: 'Aucun rôle - Twake Teams Connect',
		skipLink: 'Aller au contenu',
		notFoundTitle: 'Cette page n’existe pas',
		signInFailedTitle: 'La connexion n’a pas abouti',
		signInFailedWindowTitle: 'Connexion impossible - Twake Teams Connect',
		sessionEndedTitle: 'Votre session est terminée',
		sessionEndedWindowTitle: 'Session terminée - Twake Teams Connect',
		unavailableTitle: 'La plateforme ne répond pas',
		unavailableWindowTitle: 'Plateforme indisponible - Twake Teams Connect'
	}
};
