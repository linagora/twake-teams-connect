import type { Catalogue } from '../catalogue.js';
import { APP_NAME, SCRIPT_NAME } from '../names.js';

const SIGN_IN_URL_SENT = 'l’adresse de connexion que le bot de la passerelle vous a envoyée';
const RETRY = `Rouvrez ${SIGN_IN_URL_SENT}.`;

// French is the language of the bridge bot, and the one of a reader whose browser names none of
// the seven. The steps of the connection are those of docs/setup-m365.md, in the Microsoft Entra
// admin center's own words: the labels of its pages are given in English too, since no run saw
// them in French.
export const FRENCH: Catalogue = {
	common: { backToTwakeChat: 'Retourner dans Twake Chat' },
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
		teamStep:
			'Ajouter les comptes invités à une équipe dans Microsoft Teams : un invité doit appartenir à au moins une équipe avant que Teams fonctionne pour lui, ce qui peut prendre jusqu’à 12 heures.',
		assignGuestsStep:
			'Attribuer les comptes invités à l’application : sous Utilisateurs et groupes (Users and groups), Ajouter un utilisateur/groupe (Add user/group), choisissez chaque compte invité, puis Attribuer (Assign).',
		script: (appId) =>
			`Pour un tenant partenaire, un script fait tout cela en une commande, comptes invités compris : ${SCRIPT_NAME}, que la personne qui vous a envoyé cette URL de connexion peut vous donner. Son paramètre -AppId est ${appId}.`,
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
		}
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
			'• chat <email> [<email> ...] : ouvre une discussion Teams avec ces personnes',
			'• help : affiche cette aide'
		],
		unknownCommand: 'Commande inconnue. Envoyez help pour voir les commandes.'
	}
};
