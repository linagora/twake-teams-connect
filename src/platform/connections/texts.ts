import type { SIGN_IN_SCOPES } from '../../product/port.js';
import type { ConnectionFailure, ConnectionRole } from '../schema.js';
import type { BridgeProgress } from './tenants.js';

// The words of the pages a tenant admin meets, in the two languages of the platform's pages. A page
// of the platform needs no catalogue of a library: a tenant admin has no Twake account and runs no
// application, so the platform renders them itself.
export type Language = 'fr' | 'en';

export interface FailureText {
	readonly title: string;
	readonly message: string;
}

type SignInScope = (typeof SIGN_IN_SCOPES)[number];

export interface Text {
	readonly connectTitle: string;
	// The organization asks for a tenant in a role, whose phrase follows.
	readonly connectIntro: (organization: string, rolePhrase: string) => string;
	readonly rolePhrase: Readonly<Record<ConnectionRole, string>>;
	readonly roleExplanation: Readonly<Record<ConnectionRole, string>>;
	readonly permissionsTitle: string;
	readonly permissionsIntro: string;
	readonly permissions: Readonly<Record<SignInScope, string>>;
	readonly nextTitle: string;
	readonly next: readonly string[];
	readonly continueLabel: string;
	readonly validity: (expiresAt: string) => string;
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
	readonly failures: Readonly<Record<ConnectionFailure, FailureText>>;
}

// The name the platform's script gives the LINAGORA app, as the tenant's enterprise application
// shows it.
const APP_NAME = 'Twake Teams Connect';
const SCRIPT_NAME = 'setup-partner-tenant.ps1';

// The steps are those of docs/setup-m365.md, in the Microsoft Entra admin center's own words: the
// labels of its pages are given in English too, since no run saw them in French.
export const TEXTS: Readonly<Record<Language, Text>> = {
	fr: {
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
		validity: (expiresAt) =>
			`Cette URL de connexion ne sert qu’une fois et expire le ${expiresAt}.`,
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
	en: {
		connectTitle: 'Connect your Microsoft 365 tenant',
		connectIntro: (organization, rolePhrase) =>
			`${organization} asks you to connect your Microsoft 365 tenant to its Twake Chat, ${rolePhrase}.`,
		rolePhrase: { home: 'as its home tenant', partner: 'as a partner tenant' },
		roleExplanation: {
			home: 'The home tenant is the organization’s own Microsoft 365 tenant, where the people who moved to Twake Chat keep a licensed Teams account.',
			partner:
				'A partner tenant is the Microsoft 365 tenant of partners who stay on Teams: the organization’s people chat with them from Twake Chat, through guest accounts in your tenant.'
		},
		permissionsTitle: `What the ${APP_NAME} app may do in your tenant`,
		permissionsIntro:
			'You consent on Microsoft’s page to these permissions, all of them delegated: the app acts only in the name of an account that signs in to it. Once your tenant is connected, this page tells you how to limit it to the accounts you assign to it.',
		permissions: {
			'User.Read':
				'Read the profile of the account that signs in: its id, its type, its email address and its organization.',
			offline_access: 'Stay signed in, so that an account’s link outlives its first sign-in.',
			'Chat.Read':
				'Read the messages and the members of the Teams chats of the accounts that link, and subscribe to their change notifications.',
			'ChatMessage.Send':
				'Send in Teams the messages that the accounts that link write in Twake Chat.',
			'Chat.Create': 'Open Teams chats for the accounts that link.',
			'ChatMember.ReadWrite':
				'Add and remove the members of the group chats of the accounts that link.'
		},
		nextTitle: 'What happens next',
		next: [
			'You sign in on Microsoft’s page, as an administrator of your tenant, and consent for the whole tenant.',
			'You sign in once more, with the same account, so that we read your tenant’s name and domains: that sign-in only asks to read your profile, and no token of it is kept.',
			'This page then lists what is left to do in your tenant.'
		],
		continueLabel: 'Continue to Microsoft',
		validity: (expiresAt) => `This connection URL works once and expires on ${expiresAt}.`,
		connectedTitle: 'Tenant connected',
		connectedIntro: (tenant, organization, rolePhrase) =>
			`The tenant ${tenant} is connected to ${organization}’s Twake Chat, ${rolePhrase}.`,
		progress: {
			starting: 'The organization’s bridge is being started, which takes a few minutes.',
			restarting:
				'The organization’s bridge is restarting with your tenant, which takes a few seconds.',
			waiting: 'The organization’s bridge starts once its home tenant is connected.'
		},
		leftTitle: 'What is left to do in your tenant',
		leftIntro:
			'Until you require assignment, Microsoft lets every account of your tenant sign in to the app: do these steps now, so that only the accounts concerned use it.',
		requireAssignmentStep: `Require assignment: in the Microsoft Entra admin center, under Enterprise applications, open ${APP_NAME}, then Properties, set “Assignment required?” to Yes and save. Users and other applications must then be assigned to the app before they can use it.`,
		assignStep:
			'Assign the accounts concerned, and only them: under Users and groups, Add user/group, pick each account, then Assign.',
		inviteStep:
			'Invite the guest accounts: under Users, New user, Invite external user, with the email address the organization gives you for each person. Each person receives an invitation by email, which they redeem.',
		teamStep:
			'Add the guest accounts to a team in Microsoft Teams: a guest must be in at least one team before Teams works for them, which can take up to 12 hours.',
		assignGuestsStep:
			'Assign the guest accounts to the app: under Users and groups, Add user/group, pick each guest account, then Assign.',
		script: (appId) =>
			`For a partner tenant, one script does all of this in one command, the guest accounts included: ${SCRIPT_NAME}, which the person who sent you this connection URL can give you. Its -AppId is ${appId}.`,
		failures: {
			unknown: {
				title: 'Unknown connection URL',
				message:
					'This connection URL matches no connection in progress. Ask the person who sent it for a new one.'
			},
			used: {
				title: 'Connection URL already used',
				message:
					'This connection URL was already used: it works once. Ask the person who sent it for a new one.'
			},
			expired: {
				title: 'Connection URL expired',
				message: 'This connection URL expired. Ask the person who sent it for a new one.'
			},
			revoked: {
				title: 'Connection URL revoked',
				message:
					'This connection URL was revoked: it can no longer connect a tenant. Ask the person who sent it for a new one.'
			},
			'step expired': {
				title: 'Step expired',
				message:
					'This step of the connection expired or was already used: no tenant is connected. Open the connection URL again to start over.'
			},
			'bridge unavailable': {
				title: 'Connection unavailable for now',
				message:
					'The organization’s bridge cannot take a tenant for now. Open the connection URL again in a few minutes, or ask the person who sent it.'
			},
			'home tenant exists': {
				title: 'Home tenant already connected',
				message:
					'The organization already has a home tenant: this connection URL can no longer connect yours. Ask the person who sent it.'
			},
			'consent refused': {
				title: 'Consent not given',
				message:
					'Microsoft did not give the consent: no tenant is connected. Open the connection URL again to start over, with an administrator account of your tenant.'
			},
			'sign-in refused': {
				title: 'Sign-in interrupted',
				message:
					'The sign-in to your tenant did not complete: no tenant is connected. Open the connection URL again to start over.'
			},
			'other tenant': {
				title: 'Not the tenant that consented',
				message:
					'The account that signed in does not belong to the tenant that consented: no tenant is connected. Open the connection URL again to start over, with the same administrator account.'
			},
			'unusable organization': {
				title: 'Tenant unreadable',
				message:
					'Microsoft gave no name or domain that the bridge can take for your tenant: no tenant is connected. Ask the person who sent you this connection URL.'
			},
			'already connected': {
				title: 'Tenant already connected',
				message:
					'Your tenant is already connected to the organization: nothing changed. Ask the person who sent you this connection URL.'
			},
			'name taken': {
				title: 'Name already taken',
				message:
					'Another tenant of the organization has your tenant’s name: no tenant is connected. Ask the person who sent you this connection URL.'
			},
			'credentials rejected': {
				title: 'Connection impossible for now',
				message:
					'The connection could not be made: the problem is on our side, and we were told. Open the connection URL again in a few hours.'
			},
			'microsoft unavailable': {
				title: 'Microsoft does not answer',
				message:
					'Microsoft did not answer in time: no tenant is connected. Open the connection URL again in a few minutes.'
			},
			'not connected': {
				title: 'Tenant not connected',
				message:
					'The bridge could not take your tenant: no tenant is connected. Open the connection URL again in a few minutes, or ask the person who sent it.'
			}
		}
	}
};
