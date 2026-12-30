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
	// What the home says of a certificate: its name, the day it ends and its state.
	readonly credentials: {
		readonly bridgeEnding: string;
		readonly bridgeEnded: string;
		readonly onboardingValid: string;
		readonly unavailable: string;
	};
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
	readonly tenants: TenantsTexts;
}

// The Tenants section's words.
export interface TenantsTexts {
	readonly navigation: string;
	readonly title: string;
	readonly windowTitle: (name: string) => string;
	readonly status: {
		readonly waiting: string;
		readonly starting: string;
		readonly startFailed: string;
		readonly running: string;
		readonly creationFailed: string;
		readonly waitingDescription: string;
		readonly runningDescription: string;
		// The step a failed start stopped at is given in words, as the other sections word it.
		readonly startFailedDescription: (step: string) => string;
	};
	readonly step: { readonly registrations: string };
	readonly connected: {
		readonly home: string;
		readonly partner: string;
		readonly noHome: string;
		readonly noPartners: string;
		// The two email domains of a tenant, listed as the language lists two.
		readonly domains: (first: string, second: string) => string;
		readonly correct: string;
		readonly disconnect: string;
		// The optional permissions that a tenant's last session found given, by their names in the language
		// (the three the platform knows), and the sentence for none.
		readonly optionalConsents: (names: string) => string;
		readonly optionalConsentsNone: string;
		readonly optionalConsentNames: {
			readonly files: string;
			readonly photos: string;
			readonly edits: string;
		};
	};
	readonly todo: {
		readonly summary: string;
		readonly requireAssignment: string;
		readonly invite: string;
		readonly script: (appId: string) => string;
	};
	readonly connect: {
		readonly askHome: string;
		readonly askPartner: string;
		readonly homeConnected: string;
		readonly givenTitleHome: string;
		readonly givenTitlePartner: string;
		readonly copied: string;
		// What the sentence says of a URL's expiry, around the time that the console writes.
		readonly expires: RegExp;
		readonly notRunning: string;
		readonly agreementRequired: string;
	};
	readonly pending: {
		readonly empty: string;
		readonly noAttempt: string;
		// The first of February 2027, as the language writes the first of a month.
		readonly firstOfFebruary: RegExp;
		readonly revoke: string;
		readonly revoked: string;
		readonly consentRefused: string;
		readonly alreadyConnected: string;
		readonly nameTaken: string;
	};
	readonly correct: {
		readonly title: string;
		readonly submit: string;
		readonly cancel: string;
		readonly problemEmpty: string;
		readonly problemNone: string;
		readonly problemNotADomain: string;
		readonly problemTaken: string;
		readonly unchanged: string;
		readonly done: (name: string, progress: string) => string;
	};
	readonly disconnect: {
		readonly titlePartner: string;
		readonly titleHome: string;
		readonly warningPartner: string;
		readonly warningHome: string;
		readonly confirm: string;
		readonly cancel: string;
		readonly donePartner: (name: string, progress: string, stays: string) => string;
		readonly doneHome: (name: string, progress: string, stays: string) => string;
		// What stays in the tenant, for as many guest accounts that the platform made there as it counts.
		readonly stays: (guestAccounts: number) => string;
	};
	readonly progress: {
		readonly starting: string;
		readonly restarting: string;
		readonly waiting: string;
	};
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
	// What the cell of a value the platform does not tell says, and the one of the links of a bridge
	// that has none.
	readonly unknown: string;
	readonly noLink: string;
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
			noLink: 'No link',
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
		credentials: {
			bridgeEnding: "Certificate of the bridges' appEnds on January 1, 2028To renew",
			bridgeEnded: "Certificate of the bridges' appEnded on January 1, 2028Ended",
			onboardingValid: 'Certificate of the onboarding appEnds on December 24, 2029Valid',
			unavailable: 'The platform did not tell when they end. Reload the page.'
		},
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
		},
		tenants: {
			navigation: 'Tenants',
			title: 'Tenants',
			windowTitle: (name) => `Tenants of ${name} - Twake Teams Connect`,
			status: {
				waiting: 'Waiting for its home tenant',
				starting: 'Starting',
				startFailed: 'Start failed',
				running: 'Running',
				creationFailed: 'Creation stopped',
				waitingDescription:
					"The bridge starts once the organization's home tenant is connected. Ask for its connection URL below, and send it to the tenant admin of your Microsoft 365 tenant.",
				runningDescription:
					'The bridge runs. The people on the allowlist can link their Teams accounts in the tenants below.',
				startFailedDescription: (step) =>
					`The home tenant is connected, but the bridge did not start: it stopped at: ${step}. Tell LINAGORA.`
			},
			step: { registrations: 'registration with the homeserver' },
			connected: {
				home: 'Home tenant',
				partner: 'Partner tenant',
				noHome: 'No home tenant is connected yet.',
				noPartners: 'No partner tenant is connected.',
				domains: (first, second) => `Email domains: ${first} and ${second}`,
				correct: 'Correct',
				disconnect: 'Disconnect',
				optionalConsents: (names) => `Optional permissions given: ${names}.`,
				optionalConsentsNone: 'Optional permissions given: none.',
				optionalConsentNames: { files: 'files', photos: 'photos', edits: 'edits and deletions' }
			},
			todo: {
				summary: 'What is left to do in this tenant',
				requireAssignment: 'Require assignment: in the Microsoft Entra admin center',
				invite: 'Invite the guest accounts: under Users, New user, Invite external user',
				script: (appId) =>
					`For a partner tenant, one script does all of this in one command, the guest accounts included: setup-partner-tenant.ps1, which LINAGORA gives. Its -AppId is ${appId}.`
			},
			connect: {
				askHome: 'Ask for a URL for the home tenant',
				askPartner: 'Ask for a URL for a partner tenant',
				homeConnected: "The organization's home tenant is connected: a bridge has one.",
				givenTitleHome: 'Connection URL for the home tenant',
				givenTitlePartner: 'Connection URL for a partner tenant',
				copied: 'The URL is copied.',
				expires: /^It is valid until .+ UTC and works once\.$/,
				notRunning:
					'A connection URL can be asked for once the bridge is made, and not while it is being deleted.',
				agreementRequired:
					'The organization has not given its agreement yet: one of its admins accepts it in Twake Pro, on the Microsoft Teams page. Ask for the URL after that.'
			},
			pending: {
				empty: 'No connection URL is waiting for a tenant admin.',
				noAttempt: 'Not opened yet',
				firstOfFebruary: /^Feb 1, 2027\D/,
				revoke: 'Revoke',
				revoked: 'The connection URL was revoked: it works no more.',
				consentRefused:
					'The tenant admin did not give the consent. They open the URL again and consent with an administrator account of their tenant.',
				alreadyConnected: 'This tenant is connected to the organization already: nothing changed.',
				nameTaken:
					"Another tenant of the organization has this tenant's name. Correct the name of the other one above, then the tenant admin opens the URL again."
			},
			correct: {
				title: 'Correct the tenant',
				submit: 'Save',
				cancel: 'Cancel',
				problemEmpty: 'Enter a name.',
				problemNone: 'Enter at least one domain, such as contoso.com.',
				problemNotADomain: 'Enter domains such as contoso.com, one on each line.',
				problemTaken: 'Another tenant of the organization has this name.',
				unchanged: 'Nothing changed: correct the name or the domains first.',
				done: (name, progress) => `${name} was corrected. ${progress}`
			},
			disconnect: {
				titlePartner: 'Disconnect the partner tenant?',
				titleHome: 'Disconnect the home tenant?',
				warningPartner: 'The tenant leaves the bridge. The links made in it end',
				warningHome: 'Every link of the organization ends, whatever the tenant it is made in',
				confirm: 'Disconnect',
				cancel: 'Cancel',
				donePartner: (name, progress, stays) =>
					`${name} was disconnected. The links made in it end, and the bridge bot tells the people concerned. ${progress} ${stays}`,
				doneHome: (name, progress, stays) =>
					`${name} was disconnected. Every link ends, and the bridge bot tells the people concerned. ${progress} ${stays}`,
				stays: (guestAccounts) =>
					[
						'The LINAGORA app stays in the tenant, with the consent that its tenant admin gave.',
						...(guestAccounts === 0
							? []
							: [
									`The guest accounts that the platform made there for the allowlist’s people stay too, with the access that the tenant gave them: ${guestAccounts}.`
								]),
						'The admin guide says how its tenant admin removes what stays.'
					].join(' ')
			},
			progress: {
				starting: 'The bridge starts with the tenants, which takes a few minutes.',
				restarting: 'The bridge restarts with the change, which takes a few seconds.',
				waiting: 'The bridge now waits for its home tenant.'
			}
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
			noLink: 'Aucune liaison',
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
		credentials: {
			bridgeEnding:
				'Certificat de l’application des passerellesExpire le 1er janvier 2028À renouveler',
			bridgeEnded: 'Certificat de l’application des passerellesA expiré le 1er janvier 2028Expiré',
			onboardingValid: 'Certificat de l’application d’onboardingExpire le 24 décembre 2029Valide',
			unavailable: 'La plateforme n’a pas dit quand ils expirent. Rechargez la page.'
		},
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
		},
		tenants: {
			navigation: 'Tenants',
			title: 'Tenants',
			windowTitle: (name) => `Tenants de ${name} - Twake Teams Connect`,
			status: {
				waiting: 'En attente de son tenant d’accueil',
				starting: 'Démarrage',
				startFailed: 'Démarrage en échec',
				running: 'En marche',
				creationFailed: 'Création interrompue',
				waitingDescription:
					'La passerelle démarre dès que le tenant d’accueil de l’organisation est connecté. Demandez ci-dessous l’URL de connexion de ce tenant, et envoyez-la à l’administrateur de votre tenant Microsoft 365.',
				runningDescription:
					'La passerelle fonctionne. Les personnes de la liste d’autorisation peuvent lier leurs comptes Teams dans les tenants ci-dessous.',
				startFailedDescription: (step) =>
					`Le tenant d’accueil est connecté, mais la passerelle n’a pas démarré : elle s’est arrêtée à l’étape : ${step}. Prévenez LINAGORA.`
			},
			step: { registrations: 'enregistrement auprès du homeserver' },
			connected: {
				home: 'Tenant d’accueil',
				partner: 'Tenant partenaire',
				noHome: 'Aucun tenant d’accueil n’est encore connecté.',
				noPartners: 'Aucun tenant partenaire n’est connecté.',
				domains: (first, second) => `Domaines de messagerie : ${first} et ${second}`,
				correct: 'Corriger',
				disconnect: 'Déconnecter',
				optionalConsents: (names) => `Permissions facultatives données : ${names}.`,
				optionalConsentsNone: 'Permissions facultatives données : aucune.',
				optionalConsentNames: {
					files: 'fichiers',
					photos: 'photos',
					edits: 'modifications et suppressions'
				}
			},
			todo: {
				summary: 'Ce qu’il reste à faire dans ce tenant',
				requireAssignment: 'Exiger l’attribution : dans le centre d’administration Microsoft Entra',
				invite: 'Inviter les comptes invités : sous Utilisateurs (Users)',
				script: (appId) =>
					`Pour un tenant partenaire, un script fait tout cela en une commande, comptes invités compris : setup-partner-tenant.ps1, que LINAGORA fournit. Son paramètre -AppId est ${appId}.`
			},
			connect: {
				askHome: 'Demander une URL pour le tenant d’accueil',
				askPartner: 'Demander une URL pour un tenant partenaire',
				homeConnected:
					'Le tenant d’accueil de l’organisation est connecté : une passerelle n’en a qu’un.',
				givenTitleHome: 'URL de connexion du tenant d’accueil',
				givenTitlePartner: 'URL de connexion d’un tenant partenaire',
				copied: 'L’URL est copiée.',
				expires: /^Elle est valable jusqu’au .+ UTC et ne sert qu’une fois\.$/,
				notRunning:
					'On peut demander une URL de connexion une fois la passerelle créée, et pas pendant sa suppression.',
				agreementRequired:
					'L’organisation n’a pas encore donné son accord : l’un de ses administrateurs l’accepte dans Twake Pro, à la page Microsoft Teams. Demandez l’URL ensuite.'
			},
			pending: {
				empty: 'Aucune URL de connexion n’attend un administrateur du tenant.',
				noAttempt: 'Pas encore ouverte',
				firstOfFebruary: /^1er févr\. 2027\D/,
				revoke: 'Révoquer',
				revoked: 'L’URL de connexion est révoquée : elle ne sert plus.',
				consentRefused:
					'L’administrateur du tenant n’a pas donné son consentement. Il rouvre l’URL et consent avec un compte administrateur de son tenant.',
				alreadyConnected: 'Ce tenant est déjà connecté à l’organisation : rien n’a changé.',
				nameTaken:
					'Un autre tenant de l’organisation porte le nom de ce tenant. Corrigez le nom de l’autre ci-dessus, puis l’administrateur du tenant rouvre l’URL.'
			},
			correct: {
				title: 'Corriger le tenant',
				submit: 'Enregistrer',
				cancel: 'Annuler',
				problemEmpty: 'Saisissez un nom.',
				problemNone: 'Saisissez au moins un domaine, comme contoso.com.',
				problemNotADomain: 'Saisissez des domaines comme contoso.com, un par ligne.',
				problemTaken: 'Un autre tenant de l’organisation porte ce nom.',
				unchanged: 'Rien n’a changé : corrigez d’abord le nom ou les domaines.',
				done: (name, progress) => `${name} est corrigé. ${progress}`
			},
			disconnect: {
				titlePartner: 'Déconnecter le tenant partenaire ?',
				titleHome: 'Déconnecter le tenant d’accueil ?',
				warningPartner:
					'Le tenant quitte la passerelle. Les liaisons faites dans ce tenant prennent fin',
				warningHome:
					'Toutes les liaisons de l’organisation prennent fin, quel que soit le tenant où elles sont faites',
				confirm: 'Déconnecter',
				cancel: 'Annuler',
				donePartner: (name, progress, stays) =>
					`${name} est déconnecté. Les liaisons faites dans ce tenant prennent fin, et le bot de la passerelle prévient les personnes concernées. ${progress} ${stays}`,
				doneHome: (name, progress, stays) =>
					`${name} est déconnecté. Toutes les liaisons prennent fin, et le bot de la passerelle prévient les personnes concernées. ${progress} ${stays}`,
				stays: (guestAccounts) =>
					[
						'L’application LINAGORA reste dans le tenant, avec le consentement que son administrateur de tenant a donné.',
						...(guestAccounts === 0
							? []
							: [
									`Les comptes invités que la plateforme y a créés pour les personnes de la liste d’autorisation restent aussi, avec les accès que le tenant leur a donnés : ${guestAccounts}.`
								]),
						'Le guide d’administration explique comment son administrateur de tenant retire ce qui reste.'
					].join(' ')
			},
			progress: {
				starting: 'La passerelle démarre avec les tenants, ce qui prend quelques minutes.',
				restarting: 'La passerelle redémarre avec la modification, ce qui prend quelques secondes.',
				waiting: 'La passerelle attend maintenant son tenant d’accueil.'
			}
		}
	}
};
