import type { LinkKind } from '../../notices.js';
import type { Catalogue } from '../catalogue.js';
import { APP_NAME, SCRIPT_NAME } from '../names.js';

const SIGN_IN_URL_SENT = 'l’adresse de connexion que le bot de la passerelle vous a envoyée';
const RETRY = `Rouvrez ${SIGN_IN_URL_SENT}.`;

const ACCOUNT_KINDS: Readonly<Record<LinkKind, string>> = {
	guest: 'compte invité',
	licensed: 'compte sous licence'
};

// French is the language of the bridge bot, and the one of a reader whose browser names none of
// the seven. The steps of the connection are those of docs/setup-m365.md, in the Microsoft Entra
// admin center's own words: the labels of its pages are given in English too, since no run saw
// them in French.
export const FRENCH: Catalogue = {
	common: {
		backToTwakeChat: 'Retourner dans Twake Chat',
		labelled: (label, value) => `${label} : ${value}`
	},
	connection: {
		connectTitle: 'Connecter votre tenant Microsoft 365',
		connectIntro: (organization, rolePhrase) =>
			`${organization} vous demande de connecter votre tenant Microsoft 365 à son Twake Chat, ${rolePhrase}.`,
		rolePhrase: { home: 'comme son tenant d’accueil', partner: 'comme un tenant partenaire' },
		roleExplanation: {
			home: 'Le tenant d’accueil est le tenant Microsoft 365 de l’organisation elle-même, où les personnes passées sur Twake Chat gardent un compte Teams sous licence.',
			partner:
				'Un tenant partenaire est le tenant Microsoft 365 de partenaires qui restent sur Teams : les personnes de l’organisation discutent avec eux depuis Twake Chat, par des comptes invités dans votre tenant.'
		},
		permissionsTitle: `Ce que l’application ${APP_NAME} peut faire dans votre tenant`,
		permissionsIntro:
			'Vous consentez, sur la page de Microsoft, à ces permissions, toutes déléguées : l’application n’agit qu’au nom d’un compte qui s’y connecte. Une fois votre tenant connecté, cette page vous dit comment la limiter aux comptes que vous lui attribuez.',
		permissions: {
			'User.Read':
				'Lire le profil du compte qui se connecte : son identifiant, son type, son adresse e-mail et son organisation.',
			offline_access:
				'Rester connecté, pour que la liaison d’un compte survive à sa première connexion.',
			'Chat.Read':
				'Lire les messages et les membres des discussions Teams des comptes liés, et s’abonner à leurs notifications de changement.',
			'ChatMessage.Send':
				'Envoyer dans Teams les messages que les comptes liés écrivent dans Twake Chat.',
			'Chat.Create': 'Ouvrir des discussions Teams pour les comptes liés.',
			'ChatMember.ReadWrite':
				'Ajouter et retirer les membres des discussions de groupe des comptes liés.'
		},
		nextTitle: 'La suite',
		next: [
			'Vous vous connectez sur la page de Microsoft, en administrateur de votre tenant, et vous consentez pour tout le tenant.',
			'Vous vous connectez une fois de plus, avec le même compte, pour que nous lisions le nom et les domaines de votre tenant : cette connexion ne demande que la lecture de votre profil, et aucun jeton n’en est gardé.',
			'Cette page vous liste ensuite ce qu’il reste à faire dans votre tenant.'
		],
		peopleByHand:
			'Ce qu’il reste à faire dans votre tenant concerne les comptes des personnes que l’organisation a choisies pour lui, à ces adresses e-mail :',
		continueLabel: 'Continuer vers Microsoft',
		validity: (expiresAt, formats) =>
			`Cette URL de connexion ne sert qu’une fois et expire le ${formats.date(expiresAt)}.`,
		connectedTitle: 'Tenant connecté',
		connectedIntro: (tenant, organization, rolePhrase) =>
			`Le tenant ${tenant} est connecté au Twake Chat de ${organization}, ${rolePhrase}.`,
		progress: {
			starting:
				'La passerelle de l’organisation est en cours de démarrage, ce qui prend quelques minutes.',
			restarting:
				'La passerelle de l’organisation redémarre avec votre tenant, ce qui prend quelques secondes.',
			waiting: 'La passerelle de l’organisation démarrera une fois son tenant d’accueil connecté.'
		},
		leftTitle: 'Ce qu’il reste à faire dans votre tenant',
		leftIntro:
			'Tant que vous n’exigez pas d’attribution, Microsoft laisse tous les comptes de votre tenant se connecter à l’application : faites ces étapes maintenant, pour que seuls les comptes concernés l’utilisent.',
		requireAssignmentStep: `Exiger l’attribution : dans le centre d’administration Microsoft Entra, sous Applications d’entreprise (Enterprise applications), ouvrez ${APP_NAME}, puis Propriétés (Properties), mettez l’option « Assignment required? » (« Affectation requise ? ») sur Oui et enregistrez. Les utilisateurs et les autres applications doivent alors être attribués à l’application avant de pouvoir s’en servir.`,
		assignStep:
			'Attribuer les comptes concernés, et eux seuls : sous Utilisateurs et groupes (Users and groups), Ajouter un utilisateur/groupe (Add user/group), choisissez chaque compte, puis Attribuer (Assign).',
		inviteStep:
			'Inviter les comptes invités : sous Utilisateurs (Users), Nouvel utilisateur (New user), Inviter un utilisateur externe (Invite external user), avec l’adresse e-mail que l’organisation vous donne pour chaque personne. Chaque personne reçoit une invitation par e-mail, qu’elle accepte.',
		assignGuestsStep:
			'Attribuer les comptes invités à l’application : sous Utilisateurs et groupes (Users and groups), Ajouter un utilisateur/groupe (Add user/group), choisissez chaque compte invité, puis Attribuer (Assign).',
		script: (appId) =>
			`Pour un tenant partenaire, un script fait tout cela en une commande, comptes invités compris : ${SCRIPT_NAME}, que l’organisation peut vous donner. Son paramètre AppId est ${appId}.`,
		optional: {
			title: 'Permissions facultatives',
			intro: `La passerelle fonctionne sans elles. Une permission que vous cochez s’ajoute à celles que l’application ${APP_NAME} détient pour tous les comptes de votre tenant, et aucune n’est retirée.`,
			grantNote:
				'Si vous cochez une case, la page de consentement de Microsoft liste aussi DelegatedPermissionGrant.ReadWrite.All : la session en a besoin pour ajouter une permission à l’application.',
			unticked:
				'Une case non cochée n’ajoute rien. Vous pourrez donner la permission plus tard, avec une URL de mise à jour que l’organisation vous enverra.',
			given: (list) =>
				`Déjà données, d’après le dernier enregistrement de la plateforme : ${list}.`,
			consents: {
				files: {
					label: 'Fichiers joints dans Teams',
					name: 'fichiers',
					text: 'Permet à la passerelle de lire les fichiers que les gens joignent à leurs messages Teams et de les transmettre dans Twake Chat. Sans elle, Twake Chat n’affiche que le nom du fichier. La permission couvre tous les fichiers que le compte lié peut ouvrir ; la passerelle ne lit que ceux qu’un message joint.'
				},
				photos: {
					label: 'Photos de profil',
					name: 'photos',
					text: 'Permet à la passerelle d’afficher la photo de profil de chaque personne de Teams comme avatar dans Twake Chat. Sans elle, l’avatar est une lettre. Une photo peut mettre un jour à apparaître. La permission donne accès au profil de base de tous les comptes de votre tenant (nom, adresse e-mail et photo) ; la passerelle ne lit que les photos.'
				},
				edits: {
					label: 'Modifications et suppressions faites dans Twake Chat',
					name: 'modifications et suppressions',
					text: 'Permet à la passerelle de modifier ou de supprimer dans Teams un message que son auteur modifie ou supprime dans Twake Chat. Sans elle, le message reste tel quel dans Teams, et le bot le dit à son auteur. La permission couvre la lecture et l’écriture dans toutes les discussions que le compte lié peut ouvrir ; la passerelle ne modifie et ne supprime que les messages de la personne qui fait le changement.'
				}
			}
		},
		setup: {
			title: 'Ce que la plateforme fait aussi dans votre tenant',
			intro: `Une fois que vous avez consenti, la plateforme prépare aussi votre tenant, dans votre propre session : elle ajoute l’application ${APP_NAME} à votre tenant, lui accorde les six permissions ci-dessous pour tous les comptes de votre tenant, puis supprime de votre tenant son application d’onboarding et ne garde aucun jeton.`,
			homeIntro: `Dans le tenant d’accueil de l’organisation, la plateforme attribue aussi l’application aux comptes des personnes de la liste d’autorisation de l’organisation, trouvés par leur adresse e-mail, puis exige l’attribution, afin que seuls ces comptes puissent s’y connecter.`,
			partnerIntro: `Dans un tenant partenaire, la plateforme invite aussi un compte invité pour chaque personne de la liste d’autorisation de l’organisation dont l’entrée nomme votre tenant, à l’adresse e-mail de son entrée et sous son nom dans l’annuaire de l’organisation, sans l’e-mail d’invitation de Microsoft. Elle attribue ensuite l’application à ces comptes et exige l’attribution, pour que seuls ces comptes puissent s’y connecter. Elle ne crée aucune équipe et n’y ajoute aucun compte invité. Si votre tenant limite qui peut inviter des invités, votre compte a aussi besoin du rôle Inviteur d’invités (Guest Inviter) ou Administrateur d’utilisateurs (User Administrator) de Microsoft Entra, sans quoi Microsoft refuse les invitations, et la page qui suit la préparation le dit.`,
			peopleIntro: {
				home: `L’organisation a choisi ces personnes pour votre tenant. La session trouve le compte de chacune à l’adresse e-mail ci-dessous et l’attribue à l’application ${APP_NAME}, pour que la personne puisse s’y connecter :`,
				partner: `L’organisation a choisi ces personnes pour votre tenant. La session trouve le compte invité de chacune à l’adresse e-mail ci-dessous, en invite un là où votre tenant n’en a pas, et l’attribue à l’application ${APP_NAME}, pour que la personne puisse s’y connecter :`
			},
			roles:
				'Votre compte doit avoir le rôle Administrateur d’applications cloud (Cloud Application Administrator) ou Administrateur d’application (Application Administrator) de Microsoft Entra. Il n’a besoin d’aucune licence Teams.',
			onboardingTitle: `Ce que l’application d’onboarding ${APP_NAME} peut faire dans votre tenant`,
			onboardingIntro:
				'Microsoft vous montre ces permissions sur sa page de consentement, que vous acceptez pour votre seul compte. Elles sont toutes déléguées : l’application n’agit qu’en votre nom, avec les droits que vos rôles vous donnent.',
			onboardingPermissions: {
				'User.Read': 'Lire votre profil, ainsi que le nom et les domaines de votre organisation.',
				'User.ReadBasic.All': 'Trouver un compte de votre tenant par son adresse e-mail.',
				'Application.Read.All':
					'Lire les applications de votre tenant, pour trouver celle de la passerelle et lire les permissions qui lui sont accordées.',
				'Application.ReadWrite.All': `Ajouter l’application ${APP_NAME} à votre tenant, et en supprimer l’application d’onboarding.`,
				'AppRoleAssignment.ReadWrite.All': `Attribuer des comptes à l’application ${APP_NAME}.`,
				'DelegatedPermissionGrant.ReadWrite.All': `Accorder à l’application ${APP_NAME} ses permissions pour tous les comptes de votre tenant.`,
				'User.Invite.All':
					'Inviter dans votre tenant les comptes invités des personnes de la liste d’autorisation, dans un tenant partenaire seulement.',
				'User.DeleteRestore.All':
					'Supprimer de votre tenant les comptes invités que la préparation a créés pour les personnes parties, là où vous cochez la case prévue, dans un tenant partenaire seulement.'
			},
			grantTitle: `Ce que la plateforme accorde à l’application ${APP_NAME}`,
			grantIntro:
				'Microsoft ne vous montre pas cet octroi, que la plateforme fait elle-même une fois que vous avez consenti à l’application d’onboarding. L’application reçoit ces six permissions, pour tous les comptes de votre tenant :',
			next: [
				'Vous vous connectez sur la page de Microsoft, en administrateur de votre tenant, et vous acceptez les permissions de l’application d’onboarding pour votre seul compte. Laissez décochée la case pour toute votre organisation, si Microsoft la montre : la session fonctionne dans les deux cas.',
				'La plateforme lit le nom et les domaines de votre tenant, y ajoute l’application, lui accorde ses permissions et supprime l’application d’onboarding de votre tenant. Elle ne garde aucun jeton.',
				'Cette page dit ensuite ce qui a été fait et ce qui reste à faire dans votre tenant.'
			],
			byHand:
				'Si vous refusez l’application d’onboarding, vous pouvez quand même connecter votre tenant : vous consentez vous-même à l’application sur la page de Microsoft, comme avant, et vous préparez votre tenant à la main.',
			byHandLabel: 'Connecter sans la préparation',
			declinedMessage:
				'Microsoft n’a pas donné le consentement à l’application d’onboarding : la plateforme n’a rien préparé dans votre tenant. Rouvrez l’URL de connexion pour recommencer : elle fonctionne toujours.',
			missingRole:
				'Si la page de Microsoft demandait l’approbation d’un administrateur, le compte avec lequel vous vous êtes connecté n’a pas le rôle dont la session a besoin.',
			declinedByHand: `Vous pouvez aussi connecter votre tenant sans l’application d’onboarding : consentez à l’application ${APP_NAME} sur la page de Microsoft, puis préparez votre tenant à la main.`,
			declinedLabel: `Consentir à l’application ${APP_NAME}`,
			done: `L’application ${APP_NAME} est dans votre tenant et y détient ses six permissions pour tous les comptes de votre tenant. La plateforme a supprimé son application d’onboarding de votre tenant et n’a gardé aucun jeton.`,
			incomplete: {
				application: `La plateforme n’a pas pu ajouter l’application ${APP_NAME} à votre tenant : Microsoft a refusé, ou n’a pas répondu. Consentez à l’application sur la page de Microsoft, comme le dit le guide, puis faites les étapes ci-dessous.`,
				grant: `La plateforme a ajouté l’application ${APP_NAME} à votre tenant, mais n’a pas pu lui accorder ses permissions : Microsoft a refusé, ou n’a pas répondu. Consentez à l’application sur la page de Microsoft, comme le dit le guide, puis faites les étapes ci-dessous.`,
				invitation: `La plateforme n’a pas invité un compte invité pour chaque personne concernée : Microsoft a refusé un appel ou n’a pas répondu, ou les personnes que cette page nomme ont une adresse e-mail dans l’un des domaines propres de votre tenant, ou que plusieurs comptes portent. Invitez vous-même les comptes invités concernés, comme le disent les étapes ci-dessous.`,
				assignment: `La plateforme n’a pas attribué l’application à tous les comptes concernés : Microsoft a refusé un appel ou n’a pas répondu, ou les personnes que cette page nomme n’ont aucun compte à leur adresse, ou en ont plusieurs. Attribuez vous-même les comptes concernés, comme le disent les étapes ci-dessous.`,
				deletion: `La plateforme n’a pas supprimé tous les comptes invités des personnes parties : Microsoft a refusé, ou n’a pas répondu. Supprimez-les vous-même dans le centre d’administration Microsoft Entra, sous Utilisateurs (Users), ou ouvrez l’URL de mise à jour ci-dessous une fois que votre compte a le rôle Administrateur d’utilisateurs ou Administrateur d’authentification privilégiée.`,
				requirement: `La plateforme n’a pas exigé l’attribution pour l’application : tous les comptes de votre tenant peuvent donc encore s’y connecter. Exigez-la vous-même, comme le disent les étapes ci-dessous, une fois les comptes concernés attribués.`,
				cleanup: `La plateforme n’a pas pu supprimer son application d’onboarding de votre tenant. Supprimez vous-même l’application d’entreprise nommée ${APP_NAME} onboarding : dans le centre d’administration Microsoft Entra, sous Applications d’entreprise (Enterprise applications).`
			},
			progress: {
				title: `Préparation de votre tenant`,
				unfinishedTitle: `Préparation à terminer`,
				stoppedTitle: `Préparation arrêtée`,
				leftAgain: (steps) =>
					`Comme la précédente, et pour la même raison, cette session n’a pas pu terminer ${steps.length > 1 ? 'ces étapes' : 'cette étape'} : ${steps.map((step) => `« ${step} »`).join(', ')}.`,
				leftAgainRole: `Chaque nouvelle session s’arrêtera là aussi, tant que le compte avec lequel vous vous êtes connecté n’aura pas l’un des rôles nommés ci-dessous.`,
				running: `La plateforme prépare votre tenant, dans votre session. Cette page se rafraîchit d’elle-même toutes les quelques secondes pendant la préparation : rafraîchissez-la vous-même si elle ne le fait pas.`,
				stepsTitle: `Les étapes de la préparation`,
				steps: {
					application: `Ajouter l’application ${APP_NAME} à votre tenant`,
					grant: `Accorder à l’application ${APP_NAME} ses six permissions pour tous les comptes de votre tenant`,
					invitation: `Inviter un compte invité pour chaque personne de la liste d’autorisation`,
					assignment: `Attribuer l’application aux comptes des personnes de la liste d’autorisation`,
					deletion: `Supprimer les comptes invités des personnes parties`,
					requirement: `Exiger l’attribution pour se connecter à l’application`,
					cleanup: `Supprimer l’application d’onboarding de votre tenant`
				},
				states: {
					waiting: `En attente`,
					running: `En cours`,
					done: `Fait`,
					nobody: `Personne pour l’instant`,
					left: `À faire`
				},
				invited: (count) => `Comptes invités par la plateforme : ${count}.`,
				assigned: (count, named) => `Comptes attribués : ${count} sur ${named}.`,
				unassigned: (count) => `Attributions retirées pour les personnes parties : ${count}.`,
				kept: (count) =>
					`Comptes de personnes parties qui restent attribués pour l’instant : ${count}. Soit la liste d’autorisation d’une autre organisation les nomme encore, soit le compte de la même personne à sa nouvelle adresse n’est pas encore prêt.`,
				deleted: (count) => `Comptes invités supprimés : ${count}.`,
				guestsKept: (count) =>
					`Comptes invités conservés : ${count}. Soit la liste d’autorisation d’une autre organisation les nomme encore, soit leur personne est revenue, soit leur attribution n’a pas été retirée.`,
				optionalHeld: (list) =>
					`Permissions facultatives que l’application détient dans votre tenant : ${list}.`,
				optionalMissing: (list) =>
					`Permissions facultatives que l’application ne détient pas, d’après le dernier enregistrement de la plateforme : ${list}. La passerelle fonctionne sans elles ; vous pourrez les donner plus tard, avec une URL de mise à jour que l’organisation vous enverra.`,
				peopleTitle: `Personnes que la plateforme n’a pas pu attribuer`,
				peopleIntro: `La plateforme n’a trouvé aucun compte, ou plusieurs, à l’adresse e-mail de ces personnes de la liste d’autorisation, et n’en a attribué aucun. Corrigez l’adresse dans la liste d’autorisation ou le compte, puis attribuez vous-même le compte, comme le disent les étapes ci-dessous.`,
				peopleReasons: {
					'no account': `aucun compte à cette adresse`,
					'several accounts': `plusieurs comptes à cette adresse`,
					'own domain': `aucun compte à cette adresse, qui est dans l’un des domaines propres de votre tenant : aucun compte invité n’est créé pour elle`,
					'invalid address': `Microsoft n’accepte pas cette adresse pour un compte invité (un signe plus, par exemple) : aucun compte invité n’est créé pour elle`
				},
				nextTitle: `La suite`,
				nobody: {
					home: `Aucune personne de la liste d’autorisation de l’organisation n’est encore rattachée à votre tenant : vous n’avez rien à faire pour l’instant. Une fois que l’organisation en aura ajouté, elle vous enverra une URL de mise à jour. Ouvrez-la et connectez-vous avec le même compte : sa session attribuera leurs comptes à l’application.`,
					partner: `Aucune personne de la liste d’autorisation de l’organisation n’est encore rattachée à votre tenant : vous n’avez rien à faire pour l’instant. Une fois que l’organisation en aura ajouté, elle vous enverra une URL de mise à jour. Ouvrez-la et connectez-vous avec le même compte : sa session invitera un compte invité pour chacune et l’attribuera à l’application.`
				},
				nobodyUntilThen: `D’ici là, seul un compte déjà attribué à l’application, ou un Administrateur général (Global Administrator), peut s’y connecter.`,
				nextByHandTitle: `Ou les ajouter à la main`,
				nextByHandIntro: `Sans URL de mise à jour, faites ces étapes pour chaque personne que l’organisation ajoute :`,
				refusals: {
					'guest invite settings': `Microsoft a refusé d’inviter les comptes invités : les paramètres d’invitation d’invités (Guest invite settings) de votre tenant, ou les rôles du compte avec lequel vous êtes connecté, ne le permettent pas. Dans le centre d’administration Microsoft Entra, sous Entra ID, Identités externes (External Identities), Paramètres de collaboration externe (External collaboration settings), « Paramètres d’invitation d’invités » décide qui peut inviter des invités : il doit autoriser votre compte, ou votre compte doit avoir le rôle Inviteur d’invités (Guest Inviter) ou Administrateur d’utilisateurs (User Administrator). Un changement de ces paramètres peut mettre de 15 à 60 minutes à s’appliquer.`,
					'cross-tenant access settings': `Microsoft a refusé d’inviter un compte invité à cause des paramètres d’accès inter-abonnés (Cross-tenant access settings) de votre tenant : ils doivent autoriser la collaboration B2B avec l’organisation de la personne invitée, et l’administrateur de cette organisation doit l’autoriser aussi. Dans le centre d’administration Microsoft Entra, sous Entra ID, Identités externes (External Identities), vérifiez les paramètres d’accès inter-abonnés.`,
					other: `Microsoft a refusé d’inviter un compte invité, sans dire pourquoi. Un paramètre de votre tenant en est d’ordinaire la cause. Dans le centre d’administration Microsoft Entra, sous Entra ID, Identités externes (External Identities), vérifiez les paramètres de collaboration externe (External collaboration settings : « Paramètres d’invitation d’invités » (Guest invite settings) décide qui peut inviter des invités, et « Restrictions de collaboration » (Collaboration restrictions) autorise ou refuse les invitations vers des domaines) et les paramètres d’accès inter-abonnés (Cross-tenant access settings). Votre compte peut aussi avoir besoin du rôle Inviteur d’invités (Guest Inviter) ou Administrateur d’utilisateurs (User Administrator).`
				},
				roleNames: {
					'Cloud Application Administrator':
						'Administrateur d’applications cloud (Cloud Application Administrator)',
					'Application Administrator': 'Administrateur d’application (Application Administrator)',
					'Privileged Role Administrator':
						'Administrateur de rôle privilégié (Privileged Role Administrator)',
					'User Administrator': 'Administrateur d’utilisateurs (User Administrator)',
					'Privileged Authentication Administrator':
						'Administrateur d’authentification privilégiée (Privileged Authentication Administrator)',
					'Guest Inviter': 'Inviteur d’invités (Guest Inviter)'
				},
				rolesTitle: `Rôles dont ces étapes ont besoin`,
				rolesIntro: `Microsoft a refusé ces étapes, comme il le fait quand un rôle manque au compte avec lequel vous vous êtes connecté.`,
				rolesWhere: `Dans le centre d’administration Microsoft Entra, sous Utilisateurs (Users), ouvrez ce compte, puis Rôles attribués (Assigned roles). Un Administrateur de rôle privilégié (Privileged Role Administrator) ou un Administrateur général (Global Administrator) peut y ajouter l’un des rôles nommés pour chaque étape :`,
				finishTitle: `Pour terminer`,
				finishWait: `Attendez quelques minutes, le temps que Microsoft applique le rôle.`,
				finishOpen: `Ouvrez cette URL de mise à jour et connectez-vous avec le même compte :`,
				finishOnceMended: `Une fois réglé ce qui a arrêté les étapes, ouvrez cette URL de mise à jour :`,
				finishTerms: (expiresAt, formats) =>
					`Cette URL ne sert qu’une fois et expire le ${formats.date(expiresAt)}, et sa session ne fait que les étapes restantes. Gardez-la pour vous.`,
				finishWho: `Un administrateur de votre tenant qui a ce rôle et le rôle Administrateur d’applications cloud (Cloud Application Administrator) ou Administrateur d’application (Application Administrator), ou un Administrateur général (Global Administrator), peut l’ouvrir à votre place : ce rôle seul ne permet pas à son titulaire de consentir à l’application d’onboarding.`,
				finishByHandTitle: `Ou terminer à la main`,
				interrupted: `La plateforme s’est arrêtée pendant la préparation de votre tenant. Les étapes ci-dessus montrent ce qu’elle a fait avant : faites les autres vous-même, comme le disent les étapes ci-dessous, et supprimez l’application d’onboarding si elle est encore dans votre tenant.`,
				bridgeRemoved: `L’organisation a supprimé sa passerelle pendant que la plateforme préparait votre tenant : la plateforme s’est donc arrêtée. Les étapes ci-dessus montrent ce qu’elle a fait avant : cela reste dans votre tenant tant que vous ne le retirez pas, comme le dit le guide.`,
				elsewhereTitle: `Page indisponible`,
				elsewhereMessage: `Cette page est réservée au navigateur qui a lancé la préparation, et pour peu de temps. Ouvrez-la dans ce navigateur ; si ce temps est passé, demandez à la personne qui vous a envoyé l’URL de connexion.`
			}
		},
		update: {
			title: 'Mettre à jour votre tenant Microsoft 365',
			intro: (organization, rolePhrase) =>
				`${organization} vous demande d’appliquer les changements en attente dans votre tenant Microsoft 365, qui est connecté à son Twake Chat, ${rolePhrase}.`,
			changesTitle: 'Changements en attente dans votre tenant',
			changesIntro: {
				home: `Depuis la préparation de votre tenant, l’organisation a ajouté ces personnes à sa liste d’autorisation. La session trouve le compte de chacune à l’adresse e-mail ci-dessous et l’attribue à l’application ${APP_NAME}, pour que la personne puisse s’y connecter :`,
				partner: `Depuis la préparation de votre tenant, l’organisation a ajouté ces personnes à sa liste d’autorisation. La session trouve le compte invité de chacune à l’adresse e-mail ci-dessous, en invite un là où votre tenant n’en a pas, et l’attribue à l’application ${APP_NAME}, pour que la personne puisse s’y connecter. Si votre tenant limite qui peut inviter des invités, votre compte a aussi besoin du rôle Inviteur d’invités (Guest Inviter) ou Administrateur d’utilisateurs (User Administrator) de Microsoft Entra :`
			},
			leftIntro: `Depuis la préparation de votre tenant, l’organisation a retiré ces personnes de sa liste d’autorisation, ou leur entrée ne nomme plus votre tenant, ou leur adresse a changé. La session retire au compte de chacune des adresses e-mail ci-dessous son attribution à l’application ${APP_NAME}, pour que ce compte n’ouvre plus la passerelle. Elle laisse un compte attribué là où le compte de la même personne à sa nouvelle adresse n’est pas encore prêt :`,
			deleteTitle: 'Comptes invités des personnes parties',
			deleteIntro:
				'La préparation a créé ces comptes invités dans votre tenant, pour des personnes que la liste d’autorisation de l’organisation n’y nomme plus à ces adresses :',
			deleteLabel: 'Supprimer aussi ces comptes invités pendant cette session',
			deleteNote:
				'Teams affiche alors « Unknown User » (utilisateur inconnu) à la place de leur nom dans les conversations passées, définitivement. La personne perd aussi tout autre accès que votre tenant a donné à ce compte, par exemple à des équipes et à des fichiers. Microsoft garde un compte supprimé 30 jours, pendant lesquels votre tenant peut le restaurer. Supprimer un compte demande le rôle Administrateur d’utilisateurs (User Administrator) ou Administrateur d’authentification privilégiée (Privileged Authentication Administrator) de Microsoft Entra. Si vous cochez la case, la session demande aussi à Microsoft la permission User.DeleteRestore.All, que sa page de consentement montre.',
			deleteUnticked:
				'Laissée décochée, la case ne supprime rien : ces comptes invités restent dans votre tenant, et une URL de mise à jour les propose de nouveau.',
			deleteOthers: 'La session ne supprime aucun des autres comptes ci-dessus.',
			deleteChanged:
				'Cette liste a changé pendant que la page était ouverte. Relisez-la avant de cocher la case.',
			deleteGone:
				'Il n’y a plus de compte invité à supprimer : la liste a changé pendant que la page était ouverte.',
			ticksCleared: 'Plus aucune case n’est cochée : cochez de nouveau celles que vous voulez.',
			noChanges:
				'Aucun changement n’est en attente : la session vérifie seulement que votre tenant est tel que la liste d’autorisation de l’organisation le demande, puis supprime son application d’onboarding de votre tenant.',
			againTitle: 'Pourquoi Microsoft vous redemande votre consentement',
			again:
				'Chaque session supprime l’application d’onboarding de votre tenant à sa fin, pour qu’il n’en reste rien. Microsoft affiche donc de nouveau sa page de consentement, que vous acceptez pour votre seul compte. Elle ne demande que les permissions dont les changements ci-dessus ont besoin.',
			apply:
				'La plateforme applique les changements ci-dessus à votre tenant, supprime l’application d’onboarding de votre tenant et ne garde aucun jeton.',
			validity: (expiresAt, formats) =>
				`Cette URL de mise à jour ne sert qu’une fois et expire le ${formats.date(expiresAt)}.`,
			done: `La plateforme a appliqué les changements en attente dans votre tenant, puis a supprimé son application d’onboarding de votre tenant sans garder de jeton.`
		},
		failures: {
			unknown: {
				title: 'URL de connexion inconnue',
				message:
					'Cette URL de connexion ne correspond à aucune connexion en cours. Demandez-en une nouvelle à la personne qui vous l’a envoyée.'
			},
			used: {
				title: 'URL de connexion déjà utilisée',
				message:
					'Cette URL de connexion a déjà servi : elle ne sert qu’une fois. Si c’est vous qui l’avez utilisée, votre tenant est connecté ; sinon, demandez-en une nouvelle à la personne qui vous l’a envoyée.'
			},
			expired: {
				title: 'URL de connexion expirée',
				message:
					'Cette URL de connexion a expiré. Demandez-en une nouvelle à la personne qui vous l’a envoyée.'
			},
			revoked: {
				title: 'URL de connexion révoquée',
				message:
					'Cette URL de connexion a été révoquée : elle ne peut plus connecter de tenant. Demandez-en une nouvelle à la personne qui vous l’a envoyée.'
			},
			'step expired': {
				title: 'Étape expirée',
				message:
					'Cette étape de la connexion a expiré ou a déjà servi. Rouvrez l’URL de connexion : elle dit si votre tenant est connecté, ou vous laisse recommencer.'
			},
			'other browser': {
				title: 'Autre navigateur',
				message:
					'Cette réponse de Microsoft est arrivée dans un autre navigateur que celui qui a commencé la connexion : aucun tenant n’est connecté. Rouvrez l’URL de connexion, dans un seul navigateur, et passez par toutes les pages, du début à la fin.'
			},
			'bridge unavailable': {
				title: 'Connexion indisponible pour l’instant',
				message:
					'La passerelle de l’organisation ne peut pas recevoir de tenant pour l’instant. Rouvrez l’URL de connexion dans quelques minutes, ou demandez à la personne qui vous l’a envoyée.'
			},
			'home tenant exists': {
				title: 'Tenant d’accueil déjà connecté',
				message:
					'L’organisation a déjà un tenant d’accueil : cette URL de connexion ne peut plus connecter le vôtre. Demandez à la personne qui vous l’a envoyée.'
			},
			'consent refused': {
				title: 'Consentement non donné',
				message:
					'Microsoft n’a pas donné le consentement : aucun tenant n’est connecté. Rouvrez l’URL de connexion pour recommencer, avec un compte administrateur de votre tenant.'
			},
			'sign-in refused': {
				title: 'Connexion interrompue',
				message:
					'La connexion à votre tenant n’a pas abouti : aucun tenant n’est connecté. Rouvrez l’URL de connexion pour recommencer.'
			},
			'other tenant': {
				title: 'Autre tenant que celui qui a consenti',
				message:
					'Le compte qui s’est connecté n’appartient pas au tenant qui a consenti : aucun tenant n’est connecté. Rouvrez l’URL de connexion pour recommencer, avec le même compte administrateur.'
			},
			'unusable organization': {
				title: 'Tenant illisible',
				message:
					'Microsoft n’a pas donné de nom ou de domaine que la passerelle puisse prendre pour votre tenant : aucun tenant n’est connecté. Demandez à la personne qui vous a envoyé cette URL de connexion.'
			},
			'already connected': {
				title: 'Tenant déjà connecté',
				message:
					'Votre tenant est déjà connecté à l’organisation : rien n’a changé. Demandez à la personne qui vous a envoyé cette URL de connexion.'
			},
			'name taken': {
				title: 'Nom déjà pris',
				message:
					'Un autre tenant de l’organisation porte le nom de votre tenant : aucun tenant n’est connecté. Demandez à la personne qui vous a envoyé cette URL de connexion.'
			},
			'credentials rejected': {
				title: 'Connexion impossible pour l’instant',
				message:
					'La connexion n’a pas pu être faite : le problème est de notre côté, et nous avons été prévenus. Rouvrez l’URL de connexion dans quelques heures.'
			},
			'microsoft unavailable': {
				title: 'Microsoft n’a pas donné votre tenant',
				message:
					'Microsoft n’a pas répondu comme attendu, ou pas à temps : aucun tenant n’est connecté. Rouvrez l’URL de connexion dans quelques minutes.'
			},
			'not connected': {
				title: 'Tenant non connecté',
				message:
					'La passerelle n’a pas pu prendre votre tenant : aucun tenant n’est connecté. Rouvrez l’URL de connexion dans quelques minutes, ou demandez à la personne qui vous l’a envoyée.'
			},
			'setup running': {
				title: 'Préparation en cours',
				message:
					'Une préparation de votre tenant est en cours : rien n’a changé, et l’URL de mise à jour fonctionne toujours. Attendez la fin de cette préparation, puis rouvrez l’URL.'
			},
			'no tenant setup': {
				title: 'Rien à mettre à jour',
				message:
					'La plateforme ne prépare plus le tenant pour lequel cette URL est faite : il a été déconnecté, ou connecté de nouveau à la main. Rien n’a changé. Demandez à la personne qui vous a envoyé cette URL.'
			}
		},
		updateFailures: {
			used: {
				title: 'URL de mise à jour déjà utilisée',
				message:
					'Cette URL de mise à jour a déjà servi : elle ne sert qu’une fois. Si des changements attendent encore dans votre tenant, demandez-en une nouvelle à la personne qui vous l’a envoyée.'
			},
			expired: {
				title: 'URL de mise à jour expirée',
				message:
					'Cette URL de mise à jour a expiré. Demandez-en une nouvelle à la personne qui vous l’a envoyée.'
			},
			revoked: {
				title: 'URL de mise à jour révoquée',
				message:
					'Cette URL de mise à jour a été révoquée : la plateforme n’a rien changé dans votre tenant. Demandez-en une nouvelle à la personne qui vous l’a envoyée.'
			},
			'other browser': {
				title: 'Autre navigateur',
				message:
					'Cette réponse de Microsoft est arrivée dans un autre navigateur que celui qui a commencé la mise à jour : la plateforme n’a rien changé dans votre tenant. Rouvrez l’URL de mise à jour, dans un seul navigateur, et passez par toutes les pages, du début à la fin.'
			},
			'bridge unavailable': {
				title: 'Mise à jour indisponible pour l’instant',
				message:
					'La passerelle de l’organisation n’est pas disponible pour l’instant : la plateforme n’a rien changé dans votre tenant. Rouvrez l’URL de mise à jour dans quelques minutes, ou demandez à la personne qui vous l’a envoyée.'
			},
			'consent refused': {
				title: 'Consentement non donné',
				message:
					'Microsoft n’a pas donné le consentement : la plateforme n’a rien changé dans votre tenant. Rouvrez l’URL de mise à jour pour recommencer, avec un compte administrateur de votre tenant.'
			},
			'sign-in refused': {
				title: 'Connexion interrompue',
				message:
					'La connexion à votre tenant n’a pas abouti : la plateforme n’y a rien changé. Rouvrez l’URL de mise à jour pour recommencer.'
			},
			'other tenant': {
				title: 'Pas le tenant de cette URL',
				message:
					'Le compte qui s’est connecté n’appartient pas au tenant pour lequel cette URL est faite : la plateforme n’a rien changé. Rouvrez l’URL de mise à jour et connectez-vous avec un compte administrateur du tenant concerné.'
			},
			'credentials rejected': {
				title: 'Mise à jour impossible pour l’instant',
				message:
					'La mise à jour n’a pas pu être faite : le problème est de notre côté, et nous avons été prévenus. La plateforme n’a rien changé dans votre tenant. Rouvrez l’URL de mise à jour dans quelques heures.'
			},
			'microsoft unavailable': {
				title: 'Microsoft ne répond pas',
				message:
					'Microsoft n’a pas répondu comme attendu, ou pas à temps : la plateforme n’a rien changé dans votre tenant. Rouvrez l’URL de mise à jour dans quelques minutes.'
			}
		}
	},
	signIn: {
		unknownUrl: {
			title: 'Adresse de connexion inconnue',
			message:
				'Cette adresse de connexion n’est pas valable. Envoyez link au bot de la passerelle pour recevoir les vôtres.'
		},
		failed: {
			title: 'Connexion impossible pour l’instant',
			message:
				'La passerelle n’a pas pu traiter votre connexion. Rouvrez l’adresse de connexion dans quelques minutes.'
		},
		noDoublePuppet: {
			title: 'Liaison pas encore possible',
			message:
				'La passerelle doit pouvoir publier dans Twake Chat, sous votre compte, les messages que vous écrivez dans Teams, et votre compte ne le lui permet pas encore : l’administrateur de la passerelle doit terminer sa mise en place. Rouvrez cette adresse une fois que c’est fait.'
		},
		linkedUrl: (tenant) => ({
			title: 'Compte déjà lié',
			message: `Votre compte Teams ${tenant} est déjà lié : cette adresse n’ouvre plus de connexion.`
		}),
		otherAccount: (accountEmail) => ({
			title: 'Compte refusé',
			message: `Vous vous êtes connecté avec le compte ${accountEmail}, mais l’adresse de votre entrée dans la liste d’autorisation de la passerelle est une autre : aucune liaison n’est faite. Si ce compte est le vôtre, demandez à l’administrateur de votre organisation de remplacer l’adresse de votre entrée par celle de ce compte, puis rouvrez ${SIGN_IN_URL_SENT} : elle liera ce compte. Sinon, rouvrez cette adresse de connexion et connectez-vous avec l’adresse que la page propose.`
		}),
		linked: (tenant) => ({
			title: 'Compte lié',
			message: `Votre compte Teams ${tenant} est lié. Le bot de la passerelle vous le confirme dans Twake Chat.`
		}),
		expired: {
			title: 'Connexion expirée',
			message: `Cette connexion a expiré ou a déjà servi. ${RETRY}`
		},
		notCompleted: (tenant) => ({
			title: 'Connexion interrompue',
			message: `La connexion à ${tenant} n’a pas abouti. ${RETRY}`
		}),
		notOnAllowlist: {
			title: 'Liaison impossible',
			message:
				'Votre compte n’est plus sur la liste d’autorisation de la passerelle : demandez à l’administrateur de la passerelle de vous y ajouter.'
		},
		notConfirmed: (tenant) => ({
			title: 'Connexion non confirmée',
			message: `Microsoft n’a pas confirmé la connexion à ${tenant}. ${RETRY}`
		}),
		otherTenant: (tenant) => ({
			title: 'Compte refusé',
			message: `Vous vous êtes connecté avec un compte d’un autre tenant que ${tenant} : aucune liaison n’est faite. ${RETRY} Connectez-vous avec l’adresse que la page propose.`
		}),
		alreadyLinked: (tenant) => ({
			title: 'Compte déjà lié',
			message: `Votre compte Teams ${tenant} est déjà lié : rien n’a changé.`
		})
	},
	fileUrl: {
		noFile: {
			title: 'Fichier introuvable',
			message:
				'Aucun fichier n’est disponible à cette adresse, qui a pu expirer. Demandez à la personne qui vous a envoyé le fichier de vous le renvoyer.'
		},
		unavailable: {
			title: 'Fichier momentanément indisponible',
			message: 'Ce fichier est momentanément indisponible. Réessayez dans quelques minutes.'
		},
		fileDetails: (size, expiresAt, formats) => {
			const until = `disponible jusqu’au ${formats.day(expiresAt)}`;
			return size === null ? until : `${formats.size(size)}, ${until}`;
		}
	},
	poll: {
		label: 'Sondage',
		howToAnswer: 'Pour répondre, écrivez votre choix ici.'
	},
	platform: {
		unknownCallback: {
			title: 'Connexion inconnue',
			message:
				'Cette connexion ne correspond à aucune passerelle. Rouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée.'
		},
		bridgeUnavailable: {
			title: 'Passerelle indisponible pour l’instant',
			message:
				'La passerelle ne répond pas pour l’instant. Rouvrez cette adresse dans quelques minutes.'
		}
	},
	statements: {
		month: 'Mois',
		previousMonth: 'Mois précédent',
		noPreviousMonth: 'aucun (premier mois)',
		organizationId: 'Identifiant de l’organisation',
		domain: 'Domaine',
		billedInternalUsers: 'Collaborateurs facturés',
		previousBilledInternalUsers: 'Collaborateurs facturés le mois précédent',
		matrixAccount: 'Compte Matrix',
		name: 'Nom',
		hasJoined: 'Arrivé depuis le mois précédent',
		joined: 'Arrivés depuis le mois précédent',
		left: 'Partis depuis le mois précédent',
		yes: 'oui',
		no: 'non',
		notOver: 'Ce mois n’est pas terminé : les chiffres peuvent encore changer.',
		noDomains: 'Les domaines n’ont pas pu être lus : leur colonne est laissée vide.',
		noNames: 'Les noms n’ont pas pu être lus dans l’annuaire : leur colonne est laissée vide.'
	},
	bot: {
		portalRoomTopic:
			'Relié à une discussion Microsoft Teams. Ce salon n’est pas chiffré de bout en bout : vos messages quittent Twake Chat pour Teams.',
		help: [
			'Commandes de la passerelle Teams :',
			'• link : renvoie vos adresses de connexion, pour chaque tenant sans liaison active',
			'• unlink [<tenant>] : supprime votre liaison avec ce tenant, ou toutes vos liaisons',
			'• status : donne l’état de vos liaisons, tenant par tenant',
			'• chat <email> [<email> ...] : ouvre une discussion Microsoft Teams avec ces personnes',
			'• add <email> : ajoute cette personne à l’un de vos groupes reliés à Microsoft Teams',
			'• reopen : rouvre par vos comptes invités les discussions de votre compte sous licence',
			'• help : affiche cette aide'
		],
		unknownCommand: 'Commande inconnue. Envoyez help pour voir les commandes.',
		unencryptedDirectChat:
			'Le bot de la passerelle ne peut pas lire les messages de la discussion directe chiffrée de bout en bout où vous l’avez invité : il lit vos commandes ici. Envoyez help pour les voir.',
		linking: {
			notOnAllowlist:
				'Votre compte n’est pas sur la liste d’autorisation de la passerelle : demandez à l’administrateur de la passerelle de vous y ajouter.',
			signInLine: (tenant, url) => `• ${tenant} : ${url}`,
			signInOffer: {
				one: 'Pour lier votre compte Teams, ouvrez l’adresse du tenant et connectez-vous :',
				several:
					'Pour lier vos comptes Teams, ouvrez l’adresse de chaque tenant et connectez-vous :'
			},
			microsoftAsks:
				'Microsoft vous demande de vous connecter avec le compte Microsoft de votre organisation si vous en avez un, et sinon vous envoie un code à votre adresse e-mail, qui doit pouvoir recevoir du courrier. Si Microsoft affiche ensuite une page où une organisation partenaire demande à lire votre nom et votre adresse e-mail, acceptez-la.',
			firstSignInUrls: {
				introduction:
					'Bonjour, je suis le bot de la passerelle Teams, qui relie Twake Chat à vos comptes Teams. Vous êtes sur la liste d’autorisation de la passerelle : vous pouvez lier vos comptes. Une fois un compte lié, la passerelle agit dans Teams en votre nom : elle lit vos discussions Teams pour les afficher ici, y envoie vos messages et en ouvre de nouvelles quand vous le demandez. Vous pouvez mettre fin à une liaison à tout moment en m’envoyant unlink.',
				validity: {
					one: 'Cette adresse de connexion reste valable tant que le compte n’est pas lié. Envoyez help pour voir les commandes.',
					several:
						'Ces adresses de connexion restent valables tant que le compte du tenant n’est pas lié. Envoyez help pour voir les commandes.'
				},
				help: 'Envoyez help pour voir les commandes.'
			},
			addedSignInUrls: {
				one: 'Votre accès à la passerelle Teams a changé. Pour lier votre compte Teams du tenant suivant, ouvrez son adresse de connexion et connectez-vous :',
				several:
					'Votre accès à la passerelle Teams a changé. Pour lier vos comptes Teams des tenants suivants, ouvrez l’adresse de connexion de chacun et connectez-vous :'
			},
			readySignInUrls: {
				one: 'Votre accès au tenant suivant est prêt. Pour lier votre compte Teams, ouvrez son adresse de connexion et connectez-vous :',
				several:
					'Votre accès aux tenants suivants est prêt. Pour lier vos comptes Teams, ouvrez l’adresse de connexion de chacun et connectez-vous :'
			},
			beingPrepared: {
				announced: (tenants, formats) =>
					tenants.length > 1
						? `Votre accès aux tenants ${formats.list(tenants)} est en cours de préparation : je vous écrirai de nouveau, avec leurs adresses de connexion, dès que chacun sera prêt.`
						: `Votre accès au tenant ${formats.list(tenants)} est en cours de préparation : je vous écrirai de nouveau, avec son adresse de connexion, dès qu’il sera prêt.`,
				unavailable: (tenants, formats) =>
					tenants.length > 1
						? `Votre accès aux tenants ${formats.list(tenants)} est en cours de préparation : leurs adresses de connexion ne sont pas encore disponibles.`
						: `Votre accès au tenant ${formats.list(tenants)} est en cours de préparation : son adresse de connexion n’est pas encore disponible.`
			},
			allLinked: 'Chacun de vos tenants a déjà une liaison active : envoyez status pour les voir.',
			linkStatus: {
				title: 'État de vos liaisons :',
				none: (tenant) => `• ${tenant} : aucune`,
				preparing: (tenant) =>
					`• ${tenant} : aucune pour l’instant, votre accès est en cours de préparation`,
				broken: (tenant, linkKind) =>
					`• ${tenant} : rompue (${ACCOUNT_KINDS[linkKind]}), envoyez link pour la rétablir`,
				active: (tenant, linkKind, { receivesEvents, otherAddress }) =>
					[
						`• ${tenant} : active (${ACCOUNT_KINDS[linkKind]})`,
						...(otherAddress === null
							? []
							: [
									`par ${otherAddress}, qui n’est pas l’adresse de votre entrée dans la liste d’autorisation`
								]),
						...(receivesEvents ? [] : ['sans réception des messages Teams'])
					].join(', ')
			},
			unlinked: (tenants) =>
				tenants.length > 1
					? `Liaisons supprimées : ${tenants.join(', ')}. Vous quittez les salons de ces tenants.`
					: `Liaison supprimée : ${tenants.join(', ')}. Vous quittez les salons de ce tenant.`,
			linkHasOtherAddress: (tenant, accountEmail, entryEmail) =>
				`Votre liaison avec ${tenant} utilise le compte ${accountEmail}, alors que votre entrée dans la liste d’autorisation de la passerelle porte maintenant l’adresse ${entryEmail}. Vos échanges continuent par ce compte : si c’est bien le vôtre dans ce tenant, vous n’avez rien à faire. Pour passer au compte ${entryEmail}, envoyez unlink ${tenant}, puis link : vous quitterez les salons de ce tenant, et rouvrirez vos discussions avec chat.`,
			linksEndedByAllowlist: ({ named, removed, several }, formats) => {
				const removedLabel = formats.plural(removed, {
					one: 'un tenant retiré de la passerelle',
					other: `${formats.count(removed)} tenants retirés de la passerelle`
				});
				const list = formats.list(removed === 0 ? named : [...named, removedLabel]);
				return [
					`La liste d’autorisation de la passerelle ne permet plus ${several ? 'vos liaisons' : 'votre liaison'} avec ${list} :`,
					`${several ? 'elles ont pris fin' : 'elle a pris fin'}, et la passerelle n’agit plus dans Teams en votre nom ${several ? 'dans ces tenants' : 'dans ce tenant'}.`,
					`Vous quittez les salons ${several ? 'de ces tenants' : 'de ce tenant'}.`,
					'Si c’est une erreur, demandez à l’administrateur de la passerelle.'
				].join(' ');
			},
			bridgeRemoved:
				'La passerelle entre Twake Chat et Microsoft Teams est supprimée : plus aucune liaison avec Teams n’est possible, et la passerelle n’agit plus dans Teams en votre nom. Vos salons reliés à des discussions Teams restent ici avec leur historique, mais ce qui s’y écrit n’arrive plus dans Teams. Je quitte cette discussion : je ne répondrai plus à vos commandes.',
			noLink: {
				any: 'Vous n’avez aucune liaison.',
				tenant: (tenant) => `Vous n’avez pas de liaison avec ${tenant}.`
			},
			unknownTenant: (tenants) =>
				`Aucun de vos tenants ne porte ce nom. Vos tenants : ${tenants.join(', ')}.`,
			linked: (tenant, linkKind, email) =>
				`Liaison établie avec ${tenant} : la passerelle agit dans Teams par votre ${ACCOUNT_KINDS[linkKind]} ${email}.`,
			cannotReceiveEvents: (tenant) =>
				`${tenant} : ce compte Teams ne permet pas de recevoir les messages Teams ; ils n’arriveront pas dans Twake Chat.`,
			linkBroken: {
				SIGN_IN_REQUIRED: (tenant) =>
					`Votre liaison avec ${tenant} est rompue : Microsoft ne laisse plus la passerelle agir par votre compte Teams. Pour la rétablir, ouvrez cette adresse et connectez-vous ; les messages Teams reçus entre-temps arriveront ensuite :`,
				QUOTA_REACHED: (tenant) =>
					`Votre liaison avec ${tenant} est rompue : Teams refuse d’envoyer à la passerelle les messages de vos discussions Teams, comme il le fait quand un quota de Microsoft est atteint, pour votre compte ou pour ${tenant}. Prévenez l’administrateur du tenant ${tenant} ; une fois le quota libéré, ouvrez cette adresse et connectez-vous, et les messages Teams reçus entre-temps arriveront ensuite :`,
				ACCOUNT_REFUSED: (tenant) =>
					`Votre liaison avec ${tenant} est rompue : Teams refuse à la passerelle toutes les discussions de votre compte, comme il le fait pour un compte sans licence Teams. Si votre organisation a retiré cette licence, envoyez reopen : vos discussions avec vos partenaires continuent par vos comptes invités chez eux. Sinon, prévenez l’administrateur du tenant ${tenant} ; une fois l’accès rendu, ouvrez cette adresse et connectez-vous, et les messages Teams reçus entre-temps arriveront ensuite :`
			}
		},
		chats: {
			usage:
				'Indiquez l’adresse de la personne, ou celles de plusieurs personnes : chat <email> [<email> ...].',
			groupOpened: (emails) =>
				`La discussion Teams de groupe avec ${emails} est prête : écrivez-leur dans le salon qui porte leurs noms.`,
			groupUnsupported: (emails) =>
				`La passerelle ne peut pas ouvrir de discussion Teams de groupe avec ${emails} depuis Twake Chat : Teams ne trouve pas l’une de ces personnes, ou ne le permet pas à votre compte. Créez la discussion depuis Teams : elle apparaîtra ici avec son premier message.`,
			groupUnknown: (emails) =>
				`Teams n’a pas confirmé la création de la discussion de groupe avec ${emails} : vérifiez dans Teams si elle existe. La passerelle ne la crée pas une seconde fois, pour ne pas la doubler.`,
			groupNoLink:
				'Aucune de vos liaisons n’atteint toutes ces personnes : la passerelle ne crée une discussion Teams de groupe que par une seule liaison, avec des personnes que celle-ci atteint. Aucune discussion n’a été créée. Créez la discussion depuis Teams : elle apparaîtra ici avec son premier message.',
			groupAllLinked: (emails) =>
				`Toutes ces personnes sont sur Twake Chat : ${emails}. Elles peuvent s’y écrire mutuellement, la passerelle n’a donc créé aucune discussion Teams de groupe.`,
			groupOpenedNoRoom: (emails) =>
				`Teams a ouvert la discussion de groupe avec ${emails}, mais aucun salon n’y est relié : ces personnes sont toutes sur Twake Chat, où elles peuvent s’écrire mutuellement.`,
			opened: (email) =>
				`La discussion Teams avec ${email} est prête : écrivez-lui dans le salon qui porte son nom.`,
			unsupported: (email) =>
				`La passerelle ne peut pas ouvrir de discussion Teams avec ${email} depuis Twake Chat : demandez à cette personne de vous écrire depuis Teams, la discussion apparaîtra alors ici.`,
			failed: (email) =>
				`La passerelle n’a pas pu ouvrir la discussion Teams avec ${email} : réessayez plus tard.`,
			linkBroken: (email, tenant) =>
				`La passerelle n’a pas pu ouvrir la discussion Teams avec ${email} : votre liaison avec ${tenant} est rompue. Pour la rétablir, ouvrez l’adresse de connexion envoyée plus haut, ou envoyez link pour en recevoir une ; demandez ensuite cette discussion à nouveau.`,
			beingPrepared: (email, tenant) =>
				`La passerelle ne peut pas encore ouvrir de discussion Teams avec ${email} : votre accès au tenant ${tenant}, celui de cette adresse, est en cours de préparation.`,
			encrypted: (email) =>
				`Le salon de votre discussion Teams avec ${email} est chiffré de bout en bout : la passerelle ne le relaie plus.`,
			guestAccountRoom: (tenant, url) =>
				[
					`Une autre discussion Teams avec cette personne passe par votre compte invité chez ${tenant}, dans ce salon : ${url}`,
					'Ce salon-ci reste relié à l’ancienne discussion, celle de votre compte sous licence.'
				].join('\n'),
			ghostInviteDeclined:
				'Une personne de Microsoft Teams ne peut pas être invitée : pour lui écrire, envoyez ici chat <email>.'
		},
		adds: {
			usage: 'Indiquez l’adresse de la personne : add <email>.',
			noGroup:
				'Vous ne faites partie d’aucun groupe relié à une discussion Microsoft Teams : il n’y a aucun groupe où ajouter cette personne. Pour en lancer un, envoyez chat <email> <email> ... avec plusieurs adresses.',
			whichGroup: (email, minutes, formats) =>
				`À quel groupe faut-il ajouter ${email} ? Répondez par son numéro dans les ${formats.count(minutes)} ${formats.plural(minutes, { one: 'minute', other: 'minutes' })} qui suivent :`,
			unnamedGroup: 'un groupe sans nom',
			openedOn: (day) => `ouvert le ${day}`,
			wrongNumber: (count, formats) =>
				`Aucun groupe ne porte ce numéro : répondez par un numéro de 1 à ${formats.count(count)}, ou envoyez une autre commande.`,
			groupGone:
				'Ce groupe n’est plus relié à une discussion Microsoft Teams. Répondez par le numéro d’un autre groupe, ou envoyez de nouveau add <email>.',
			added: (email, group) =>
				`${email} fait maintenant partie du groupe${group === null ? '' : ` « ${group} »`} : la personne voit les messages envoyés à partir de maintenant, pas les précédents.`,
			already: (email, group) =>
				`${email} fait déjà partie du groupe${group === null ? '' : ` « ${group} »`} : il n’y a rien à ajouter.`,
			unreachable: (email) =>
				`La passerelle ne peut pas ajouter ${email} : le compte Teams qui l’ajouterait ne trouve personne à cette adresse. Ajoutez cette personne depuis Teams.`,
			unsupported: (email) =>
				`Teams n’a pas ajouté ${email} au groupe, ou ne le permet pas à votre compte. Ajoutez cette personne depuis Teams.`,
			failed: (email) =>
				`La passerelle n’a pas pu ajouter ${email} au groupe : réessayez plus tard.`,
			linkBroken: (email) =>
				`La passerelle n’a pas pu ajouter ${email} au groupe : votre liaison est rompue. Pour la rétablir, ouvrez l’adresse de connexion envoyée plus haut, ou envoyez link pour en recevoir une ; demandez ensuite cet ajout à nouveau.`
		},
		reopenings: {
			usage: (maxLength, formats) =>
				`Envoyez reopen pour voir les discussions que vos comptes invités peuvent reprendre. Répondez ensuite par reopen yes, par reopen suivi de numéros, ou, pour changer un message, par reopen new <texte> ou reopen old <texte>, en ${formats.count(maxLength)} caractères au plus.`,
			nothing: 'Vous n’avez aucune discussion à rouvrir par un compte invité.',
			offer: {
				chats: (count, formats) =>
					count === 1
						? 'La passerelle peut rouvrir cette discussion par votre compte invité :'
						: `La passerelle peut rouvrir ces ${formats.count(count)} discussions par vos comptes invités :`,
				later: (count, formats) =>
					`${count === 1 ? 'Une autre suivra' : `${formats.count(count)} autres suivront`} : envoyez de nouveau reopen une fois celles-ci rouvertes.`,
				newMessage: (message) =>
					`Dans la nouvelle discussion, elle écrira en votre nom : « ${message} »`,
				oldMessage: (message) => `Puis, dans l’ancienne : « ${message} »`,
				noOldMessage:
					'Elle n’écrira rien dans l’ancienne : la liaison de votre compte sous licence est rompue.',
				nothingSent: (minutes, formats) =>
					`Rien n’est encore envoyé. Répondez dans les ${formats.count(minutes)} ${formats.plural(minutes, { one: 'minute', other: 'minutes' })} qui suivent :`,
				yes: {
					one: '• reopen yes : rouvre cette discussion',
					several: '• reopen yes : rouvre toutes ces discussions'
				},
				some: '• reopen 1 2 : ne rouvre que les discussions de ces numéros',
				newWords: '• reopen new <texte> : remplace le message de la nouvelle discussion',
				oldWords: '• reopen old <texte> : remplace celui de l’ancienne',
				groups:
					'Vos groupes ne sont pas repris : demandez à un partenaire d’y ajouter votre compte invité.'
			},
			lost: (chats, formats) =>
				`Aucun de vos comptes invités ne permet de reprendre : ${formats.list(chats)}.`,
			wrongNumber: (count, formats) =>
				`L’un de ces numéros n’est pas dans la liste : répondez par des numéros de 1 à ${formats.count(count)}, ou par reopen yes.`,
			started: (count, formats) =>
				count === 1
					? 'La passerelle rouvre cette discussion : je vous réponds dès que c’est fait.'
					: `La passerelle rouvre ${formats.count(count)} discussions : je vous réponds dès que c’est fait.`,
			running: (left, formats) =>
				`La passerelle rouvre déjà vos discussions, il en reste ${formats.count(left)} : je vous réponds dès que c’est fait.`,
			done: {
				reopened: (count, formats) =>
					count === 1
						? 'Une discussion continue par votre compte invité, dans son nouveau salon.'
						: `${formats.count(count)} discussions continuent par vos comptes invités, chacune dans son nouveau salon.`,
				none: 'Aucune discussion n’a été rouverte.',
				notTold: (chats, formats) =>
					`Rouvertes, mais votre premier message n’est pas arrivé dans Teams, ou Teams ne l’a pas confirmé : ${formats.list(chats)}. Écrivez dans leur nouveau salon : rien n’a encore prévenu ces personnes que la discussion continue là.`,
				notOpened: (chats, formats) =>
					`Non rouvertes : ${formats.list(chats)}. Envoyez de nouveau reopen pour réessayer.`
			},
			unnamedChat: 'une discussion sans nom',
			others: (count, formats) => (count === 1 ? 'une autre' : `${formats.count(count)} autres`),
			messages: {
				inNewChat:
					'Bonjour, je vous écris désormais depuis cette discussion : merci de me répondre ici.',
				inOldChat:
					'Bonjour, je ne lirai bientôt plus cette discussion. Je viens de vous écrire dans une nouvelle : merci de m’y répondre.'
			}
		},
		messages: {
			failed: 'Ce message n’a pas pu être envoyé dans Teams.',
			unsupported:
				'Ce message n’a pas été envoyé : votre compte Teams ne permet pas à la passerelle d’envoyer des messages.',
			unknown:
				'Teams n’a pas confirmé ce message : vérifiez dans Teams s’il est arrivé. La passerelle ne le renvoie pas, pour ne pas le doubler.',
			linkBroken:
				'Ce message n’a pas été envoyé dans Teams : votre liaison est rompue. Pour la rétablir, ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link ; renvoyez ensuite ce message.',
			linkBrokenBesideGuest: (url) =>
				[
					`Ce message n’a pas été envoyé dans Teams : la liaison de votre compte sous licence est rompue. Écrivez plutôt à cette personne dans le salon qui passe par votre compte invité : ${url}`,
					'Pour rétablir votre liaison, ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link.'
				].join('\n'),
			imageTooLarge: (maxMegabytes) =>
				`Cette image n’a pas été envoyée dans Teams : elle dépasse ${maxMegabytes} Mo, la taille que la passerelle peut y envoyer.`,
			fileNotSent:
				'Ce fichier n’a pas été envoyé dans Teams : la passerelle n’y envoie pas de fichiers.',
			reactionNotSent: 'Votre réaction à ce message n’a pas pu être transmise à Teams.',
			reactionNotTakenBack:
				'Votre réaction à ce message n’a pas pu être retirée dans Teams : retirez-la depuis Teams.',
			imagesNotShown: (count, formats) =>
				count === 1
					? 'Une image envoyée dans Teams n’a pas pu être transmise : ouvrez Teams pour la voir.'
					: `${formats.count(count)} images envoyées dans Teams n’ont pas pu être transmises : ouvrez Teams pour les voir.`,
			filesNotShown: (names, formats) =>
				names.length === 1
					? `Le fichier ${formats.list(names.map((name) => `« ${name} »`))}, envoyé dans Teams, n’a pas pu être transmis : ouvrez Teams pour le voir.`
					: `Les fichiers ${formats.list(names.map((name) => `« ${name} »`))}, envoyés dans Teams, n’ont pas pu être transmis : ouvrez Teams pour les voir.`,
			attachmentsNotShown:
				'Un élément d’un message envoyé dans Teams, une carte par exemple, ne peut pas être affiché ici : ouvrez Teams pour le voir.',
			textCut:
				'Un message envoyé dans Teams est trop long pour s’afficher ici en entier : ouvrez Teams pour en lire la fin.',
			editNotSent:
				'Votre modification n’a pas été transmise à Teams : vos interlocuteurs Teams voient ce message tel que vous l’avez envoyé.',
			deletionNotSent:
				'Ce message n’a pas été supprimé dans Teams : vos interlocuteurs Teams le voient toujours.',
			changeTooOld:
				'Ce message est trop ancien pour que la passerelle le modifie ou le supprime dans Teams : s’il y est arrivé, vos interlocuteurs Teams le voient toujours tel qu’il était.',
			notSent:
				'Ce message n’a pas été envoyé dans Teams : la passerelle n’y transmet pas ce type de message.',
			roomForgotten:
				'Ce message n’a pas été envoyé dans Teams : ce salon n’est plus relié à sa discussion Teams. Écrivez dans le salon le plus récent de cette discussion ; s’il n’y en a pas encore, il s’ouvrira au prochain message venu de Teams.',
			editNotShown:
				'Ce message a été modifié dans Teams, mais la modification ne peut pas être affichée ici : ouvrez Teams pour la voir.',
			inviteRevokedGroup:
				'Invitation retirée : on ne peut inviter dans ce salon que des personnes de Microsoft Teams, ou des personnes reliées à Teams comme vous, puisque tous les membres de ce salon participent à la discussion Teams à laquelle il est relié. Pour ajouter une personne de Teams par son adresse e-mail, envoyez add <email> dans votre discussion directe avec le bot de la passerelle.',
			memberAdditionUnsupported:
				'Invitation retirée : Teams n’a pas ajouté cette personne à la discussion, ou ne le permet pas à votre compte. Ajoutez-la depuis Teams.',
			memberAdditionFailed:
				'Invitation retirée : la passerelle n’a pas pu ajouter cette personne à la discussion Teams. Réessayez plus tard ; si votre liaison est rompue, rétablissez-la d’abord : ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link.',
			memberRemovalUnsupported:
				'Teams n’a pas retiré cette personne de la discussion, ou ne le permet pas à votre compte : elle revient dans le salon. Retirez-la depuis Teams.',
			memberRemovalFailed:
				'La passerelle n’a pas pu retirer cette personne de la discussion Teams : elle revient dans le salon. Réessayez plus tard ; si votre liaison est rompue, rétablissez-la d’abord : ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link.'
		},
		rooms: {
			openingNotice:
				'Ce salon est relié à une discussion Microsoft Teams. Ne passent pas d’un côté à l’autre : la mise en forme du texte, les anciens messages de la discussion Teams, les modifications et suppressions faites ici, les votes des sondages, les autocollants et les localisations, ni les cartes et autres éléments propres à Teams.',
			openingNoticeEditsCross:
				'Ce salon est relié à une discussion Microsoft Teams. Ne passent pas d’un côté à l’autre : la mise en forme du texte, les anciens messages de la discussion Teams, les votes des sondages, les autocollants et les localisations, ni les cartes et autres éléments propres à Teams.',
			inviteRevoked:
				'Invitation retirée : seule la passerelle invite dans ce salon, et seulement les personnes de la discussion Teams à laquelle il est relié.',
			encrypted:
				'Ce salon est désormais chiffré de bout en bout : la passerelle ne peut plus lire ses messages, et ne relaie plus cette discussion avec Microsoft Teams, dans un sens comme dans l’autre.',
			unbridged:
				'La passerelle entre Twake Chat et Microsoft Teams est supprimée : ce salon n’est plus relié à sa discussion Teams. Ce qui s’y écrit n’arrive plus dans Teams, et les messages de Teams n’y arrivent plus. Le salon et son historique restent ici ; les personnes de Teams et le bot de la passerelle le quittent.',
			closed:
				'Ce salon n’est plus relié à sa discussion Microsoft Teams : plus aucune personne de Twake Chat n’y participe avec une liaison à Teams. Ce qui s’y écrit n’arrive plus dans Teams, et les messages de Teams n’y arrivent plus. Les personnes de Teams et le bot de la passerelle le quittent, ainsi que les personnes dont la liaison a pris fin. Pour reprendre cette discussion dans Twake Chat, reliez de nouveau votre compte Teams en envoyant link au bot de la passerelle : elle s’ouvrira dans un nouveau salon.',
			closedAfterRemoval:
				'Ce salon n’est plus relié à sa discussion Microsoft Teams : plus aucune personne de Twake Chat n’en fait partie dans Teams. Ce qui s’y écrit n’arrive plus dans Teams, et les messages de Teams n’y arrivent plus. Les personnes de Teams et le bot de la passerelle le quittent ; le salon et son historique restent ici. Pour reprendre cette discussion, demandez à une personne de la discussion Teams de vous y ajouter de nouveau : elle s’ouvrira dans un nouveau salon avec son prochain message. Vous pouvez aussi ouvrir une autre discussion en envoyant chat <email> au bot de la passerelle.'
		}
	}
};
