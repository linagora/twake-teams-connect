import type { Page } from '../../infra/pages.js';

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

const RETRY = 'Rouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée.';

export const UNKNOWN_SIGN_IN_URL: Page = {
	status: 404,
	title: 'Adresse de connexion inconnue',
	message:
		'Cette adresse de connexion n’est pas valable. Envoyez link au bot de la passerelle pour recevoir les vôtres.',
	backTo: null
};

export const SIGN_IN_FAILED: Page = {
	status: 500,
	title: 'Connexion impossible pour l’instant',
	message:
		'La passerelle n’a pas pu traiter votre connexion. Rouvrez l’adresse de connexion dans quelques minutes.',
	backTo: null
};

// A sign-in URL of an account the homeserver does not let the bridge act as opens no sign-in: a
// message the user writes in Teams could not show under their own Matrix account. The URL stays
// valid for once the bridge admin has finished.
export const NO_DOUBLE_PUPPET: Page = {
	status: 403,
	title: 'Liaison pas encore possible',
	message:
		'La passerelle doit pouvoir publier dans Twake Chat, sous votre compte, les messages que vous écrivez dans Teams, et votre compte ne le lui permet pas encore : l’administrateur de la passerelle doit terminer sa mise en place. Rouvrez cette adresse une fois que c’est fait.',
	backTo: null
};

// A sign-in URL whose tenant is linked opens no sign-in.
export function describeLinkedUrl(tenantName: string): Page {
	return {
		status: 409,
		title: 'Compte déjà lié',
		message: `Votre compte Teams ${tenantName} est déjà lié : cette adresse n’ouvre plus de connexion.`,
		backTo: null
	};
}

export function describeCallbackOutcome(
	kind: CallbackOutcomeKind,
	tenantName: string | null,
	twakeChatUrl: string
): Page {
	const tenant = tenantName ?? '';
	switch (kind) {
		case 'linked':
			return {
				status: 200,
				title: 'Compte lié',
				message: `Votre compte Teams ${tenant} est lié. Le bot de la passerelle vous le confirme dans Twake Chat.`,
				backTo: twakeChatUrl
			};
		case 'expired':
			return {
				status: 400,
				title: 'Connexion expirée',
				message: `Cette connexion a expiré ou a déjà servi. ${RETRY}`,
				backTo: null
			};
		case 'not completed':
			return {
				status: 400,
				title: 'Connexion interrompue',
				message: `La connexion à ${tenant} n’a pas abouti. ${RETRY}`,
				backTo: null
			};
		case 'not on allowlist':
			return {
				status: 403,
				title: 'Liaison impossible',
				message:
					'Votre compte n’est plus sur la liste d’autorisation de la passerelle : demandez à l’administrateur de la passerelle de vous y ajouter.',
				backTo: null
			};
		case 'not confirmed':
			return {
				status: 502,
				title: 'Connexion non confirmée',
				message: `Microsoft n’a pas confirmé la connexion à ${tenant}. ${RETRY}`,
				backTo: null
			};
		// The bridge admin, whom the alert tells, mends the credentials: a sign-in made at once
		// would meet the same rejection.
		case 'credentials rejected':
			return SIGN_IN_FAILED;
		case 'other tenant':
			return {
				status: 403,
				title: 'Compte refusé',
				message: `Vous vous êtes connecté avec un compte d’un autre tenant que ${tenant} : aucune liaison n’est faite. ${RETRY} Connectez-vous avec l’adresse que la page propose.`,
				backTo: null
			};
		case 'other account':
			return {
				status: 403,
				title: 'Compte refusé',
				message: `Vous vous êtes connecté avec un autre compte que celui de votre liaison : aucune liaison n’est faite. ${RETRY} Connectez-vous avec l’adresse que la page propose.`,
				backTo: null
			};
		case 'already linked':
			return {
				status: 409,
				title: 'Compte déjà lié',
				message: `Votre compte Teams ${tenant} est déjà lié : rien n’a changé.`,
				backTo: twakeChatUrl
			};
	}
}
