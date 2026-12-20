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
	readonly organizations: OrganizationsTexts;

	readonly organizationAdminRole: string;
	readonly homeOrganizations: string;
	readonly organizationNavigation: string;
	readonly organizationWindowTitle: (name: string) => string;
	readonly organizationDomain: (domain: string) => string;
	readonly bridgeWaitingDescription: string;
	readonly bridgeNone: string;
	readonly tenantNoHome: string;
	readonly tenantPartner: string;
	// The two email domains of a tenant, listed as the language lists two.
	readonly tenantDomains: (first: string, second: string) => string;
	readonly adminOwner: string;
	readonly adminAdmin: string;
	readonly adminDisabled: string;
	readonly adminsUnavailable: string;
	readonly adminsUnknown: string;
	readonly organizationForbiddenTitle: string;
	readonly organizationForbiddenWindowTitle: string;
	readonly trace: TraceTexts;
}

// The Trace section's words.
export interface TraceTexts {
	readonly title: string;
	readonly windowTitle: string;
	readonly refresh: string;
	readonly filterLabel: string;
	readonly filterSubmit: string;
	readonly filterClear: string;
	readonly filterProblem: string;
	readonly older: string;
	readonly end: string;
	readonly empty: string;
	readonly commandLine: string;
	readonly bridgeCreation: string;
	readonly done: string;
	readonly refusedInvalid: string;
	readonly failed: string;
	// What a creation that stopped at the homeserver's check says: the step, as a person reads it.
	readonly failedAtHomeserver: string;
	readonly bridgeAdded: string;
}

// The Organizations section's words.
export interface OrganizationsTexts {
	readonly title: string;
	readonly windowTitle: string;
	readonly refresh: string;
	readonly deployment: {
		readonly succeeded: string;
		readonly verifying: string;
		readonly failed: string;
		readonly suspended: string;
	};
	readonly bridge: {
		readonly none: string;
		readonly waiting: string;
		readonly creating: string;
		// What a bridge whose creation stopped at its registration says: the step, as a person reads it.
		readonly failedAtRegistration: string;
	};
	// What the cell of a value the platform does not tell says.
	readonly unknown: string;
	readonly createButton: string;
	readonly dialogTitle: string;
	readonly serverNameLabel: string;
	readonly homeserverUrlLabel: string;
	readonly twakeChatUrlLabel: string;
	readonly submit: string;
	readonly cancel: string;
	readonly close: string;
	readonly homeserverStep: string;
	readonly created: string;
	readonly invalidAddress: string;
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
		unavailableWindowTitle: 'Platform unavailable - Twake Teams Connect',
		organizations: {
			title: 'Organizations',
			windowTitle: 'Organizations - Twake Teams Connect',
			refresh: 'Refresh',
			deployment: {
				succeeded: 'Deployed',
				verifying: 'Verifying',
				failed: 'Failed',
				suspended: 'Suspended'
			},
			bridge: {
				none: 'No bridge',
				waiting: 'Waiting for its home tenant',
				creating: 'Creating',
				failedAtRegistration: 'Failed at: registration with the homeserver'
			},
			unknown: 'Unknown',
			createButton: 'Create the bridge',
			dialogTitle: 'Create the bridge',
			serverNameLabel: 'Server name',
			homeserverUrlLabel: 'Homeserver address',
			twakeChatUrlLabel: 'Twake Chat address',
			submit: 'Create the bridge',
			cancel: 'Cancel',
			close: 'Close',
			homeserverStep: 'Failed at: homeserver check',
			created: 'The bridge is created. It waits for its home tenant.',
			invalidAddress: 'Enter an address that starts with http:// or https://.'
		},
		organizationAdminRole: 'Organization admin',
		homeOrganizations: 'Your organizations',
		organizationNavigation: 'Organization',
		organizationWindowTitle: (name) => `Organization ${name} - Twake Teams Connect`,
		organizationDomain: (domain) => `Domain: ${domain}`,
		bridgeWaitingDescription: "The bridge starts once the organization's home tenant is connected.",
		bridgeNone: 'This organization has no bridge yet. LINAGORA creates it.',
		tenantNoHome: 'No home tenant is connected yet.',
		tenantPartner: 'Partner tenant',
		tenantDomains: (first, second) => `Email domains: ${first} and ${second}`,
		adminOwner: 'Owner',
		adminAdmin: 'Admin',
		adminDisabled: 'Account disabled',
		adminsUnavailable:
			"Twake Workplace's directory does not answer, so the administrators cannot be listed now. Try again in a moment.",
		adminsUnknown: "Twake Workplace's directory does not know this organization.",
		organizationForbiddenTitle: 'You do not administer this organization',
		organizationForbiddenWindowTitle: 'No access to this organization - Twake Teams Connect',
		trace: {
			title: 'Trace',
			windowTitle: 'Trace - Twake Teams Connect',
			refresh: 'Refresh',
			filterLabel: 'Organization',
			filterSubmit: 'Filter',
			filterClear: 'Show every organization',
			filterProblem:
				"Enter an organization's id: lowercase letters, digits and hyphens, at most 40 characters.",
			older: 'Show older changes',
			end: 'That is the oldest change recorded.',
			empty: 'No change is recorded for this organization.',
			commandLine: 'Command line',
			bridgeCreation: 'Bridge creation',
			done: 'Done',
			refusedInvalid: 'Refused: invalid',
			failed: 'Failed',
			failedAtHomeserver: 'Failed at: homeserver check',
			bridgeAdded: 'Bridge: added'
		}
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
		unavailableWindowTitle: 'Plateforme indisponible - Twake Teams Connect',
		organizations: {
			title: 'Organisations',
			windowTitle: 'Organisations - Twake Teams Connect',
			refresh: 'Actualiser',
			deployment: {
				succeeded: 'Déployée',
				verifying: 'Vérification',
				failed: 'En échec',
				suspended: 'Suspendue'
			},
			bridge: {
				none: 'Pas de passerelle',
				waiting: 'En attente de son tenant d’accueil',
				creating: 'En création',
				failedAtRegistration: 'Échec à : enregistrement auprès du homeserver'
			},
			unknown: 'Inconnu',
			createButton: 'Créer la passerelle',
			dialogTitle: 'Créer la passerelle',
			serverNameLabel: 'Nom du serveur',
			homeserverUrlLabel: 'Adresse du homeserver',
			twakeChatUrlLabel: 'Adresse de Twake Chat',
			submit: 'Créer la passerelle',
			cancel: 'Annuler',
			close: 'Fermer',
			homeserverStep: 'Échec à : vérification du homeserver',
			created: 'La passerelle est créée. Elle attend son tenant d’accueil.',
			invalidAddress: 'Saisissez une adresse qui commence par http:// ou https://.'
		},
		organizationAdminRole: 'Administrateur de l’organisation',
		homeOrganizations: 'Vos organisations',
		organizationNavigation: 'Organisation',
		organizationWindowTitle: (name) => `Organisation ${name} - Twake Teams Connect`,
		organizationDomain: (domain) => `Domaine : ${domain}`,
		bridgeWaitingDescription:
			'La passerelle démarre dès que le tenant d’accueil de l’organisation est connecté.',
		bridgeNone: 'Cette organisation n’a pas encore de passerelle. LINAGORA la crée.',
		tenantNoHome: 'Aucun tenant d’accueil n’est encore connecté.',
		tenantPartner: 'Tenant partenaire',
		tenantDomains: (first, second) => `Domaines de messagerie : ${first} et ${second}`,
		adminOwner: 'Propriétaire',
		adminAdmin: 'Administrateur',
		adminDisabled: 'Compte désactivé',
		adminsUnavailable:
			'L’annuaire de Twake Workplace ne répond pas : les administrateurs ne peuvent pas être listés pour l’instant. Réessayez dans un instant.',
		adminsUnknown: 'L’annuaire de Twake Workplace ne connaît pas cette organisation.',
		organizationForbiddenTitle: 'Vous n’administrez pas cette organisation',
		organizationForbiddenWindowTitle: 'Accès refusé à cette organisation - Twake Teams Connect',
		trace: {
			title: 'Trace',
			windowTitle: 'Trace - Twake Teams Connect',
			refresh: 'Actualiser',
			filterLabel: 'Organisation',
			filterSubmit: 'Filtrer',
			filterClear: 'Afficher toutes les organisations',
			filterProblem:
				'Saisissez l’identifiant d’une organisation : lettres minuscules, chiffres et tirets, 40 caractères au plus.',
			older: 'Afficher les changements plus anciens',
			end: 'C’est le plus ancien changement enregistré.',
			empty: 'Aucun changement n’est enregistré pour cette organisation.',
			commandLine: 'Ligne de commande',
			bridgeCreation: 'Création de passerelle',
			done: 'Fait',
			refusedInvalid: 'Refusé : invalide',
			failed: 'Échec',
			failedAtHomeserver: 'Échec à : vérification du homeserver',
			bridgeAdded: 'Passerelle : ajout'
		}
	}
};
