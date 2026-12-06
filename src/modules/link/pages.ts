import type { FastifyReply } from 'fastify';

import { escapeHtml } from '../../infra/html.js';

// The pages browsers see during a sign-in, in French like the bridge bot. None of them caches, and
// none sends its address on as a referrer: a sign-in URL's token is in it.
export interface Page {
	readonly status: number;
	readonly title: string;
	readonly message: string;
	readonly backTo: string | null;
}

// What the callback did with a sign-in.
export type CallbackOutcomeKind =
	| 'linked'
	| 'expired'
	| 'not completed'
	| 'not on allowlist'
	| 'not confirmed'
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

export async function sendPage(reply: FastifyReply, page: Page): Promise<FastifyReply> {
	const back =
		page.backTo === null
			? ''
			: `<p><a href="${escapeHtml(page.backTo)}">Retourner dans Twake Chat</a></p>\n`;
	return reply
		.code(page.status)
		.headers({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
		.type('text/html; charset=utf-8')
		.send(
			[
				'<!doctype html>',
				'<html lang="fr">',
				'<meta charset="utf-8">',
				`<title>${escapeHtml(page.title)}</title>`,
				`<h1>${escapeHtml(page.title)}</h1>`,
				`<p>${escapeHtml(page.message)}</p>`,
				`${back}</html>`
			].join('\n')
		);
}
