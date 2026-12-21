import { z } from 'zod';

import type { AdapterFailure } from './product/port.js';

// The one catalogue of what the bridge writes in Matrix: in French, the internal users' language,
// with the glossary's French terms. Command names stay short English words.

export const COMMAND_NAMES = ['link', 'unlink', 'status', 'chat', 'help'] as const;

export type CommandName = (typeof COMMAND_NAMES)[number];

// A link acts through a guest account in a partner tenant, or through a licensed account.
export const LINK_KINDS = ['guest', 'licensed'] as const;

export type LinkKind = (typeof LINK_KINDS)[number];

// What breaks a link: Microsoft refuses its refresh until its user signs in again, or Teams
// refuses to create its subscription past a quota of subscriptions.
export const LINK_BREAK_REASONS = [
	'SIGN_IN_REQUIRED',
	'QUOTA_REACHED'
] as const satisfies readonly AdapterFailure[];

export type LinkBreakReason = (typeof LINK_BREAK_REASONS)[number];

// The topic of every portal room, which a client shows with its name: the room is bridged to Teams,
// and unencrypted (#12).
export const PORTAL_ROOM_TOPIC =
	'Relié à une discussion Microsoft Teams. Ce salon n’est pas chiffré de bout en bout : vos messages quittent Twake Chat pour Teams.';

// A sign-in URL for each tenant a notice names, in the order it lists them.
const signInUrlList = z.array(z.object({ tenant: z.string(), url: z.string() }));

export type SignInUrls = z.infer<typeof signInUrlList>;

const noticeSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('help') }),
	// In the unencrypted direct chat the bridge bot opened for a user whose own was encrypted (#271).
	z.object({ kind: z.literal('unencryptedDirectChat') }),
	z.object({ kind: z.literal('unknownCommand') }),
	z.object({ kind: z.literal('notOnAllowlist') }),
	z.object({ kind: z.literal('signInUrls'), urls: signInUrlList }),
	// The first message to an internal user the allowlist names, in their direct chat with the bridge
	// bot: that they may link, what a link lets the bridge do in their name, and the sign-in offer of
	// each tenant of their entry without a link (#37).
	z.object({ kind: z.literal('firstSignInUrls'), urls: signInUrlList }),
	// In the latest direct chat of a user the bridge bot offered sign-in URLs before, once the
	// allowlist names for them a tenant it did not offer: one added to their entry, newly declared,
	// or named again after the allowlist dropped it. The sign-in offer of each such tenant without a
	// link, and of no other (#37).
	z.object({ kind: z.literal('addedSignInUrls'), urls: signInUrlList }),
	z.object({ kind: z.literal('allLinked') }),
	z.object({
		kind: z.literal('linkStatus'),
		// receivesEvents is false for a link whose account cannot receive Teams messages. broken is
		// missing from the notices the homeserver outbox kept from before it came.
		tenants: z.array(
			z.object({
				tenant: z.string(),
				linkKind: z.enum(LINK_KINDS).nullable(),
				broken: z.boolean().default(false),
				receivesEvents: z.boolean()
			})
		)
	}),
	z.object({ kind: z.literal('unlinked'), tenants: z.array(z.string()) }),
	// At the bridge's start, in the direct chat where the bridge bot confirmed them, the links the
	// allowlist no longer allows ended: their tenants, null for one the bridge no longer declares.
	z.object({ kind: z.literal('linksEndedByAllowlist'), tenants: z.array(z.string().nullable()) }),
	// At the start of a bridge that is being removed, in the latest direct chat of each internal user
	// with the bridge bot, linked or not: the bridge is removed, and the bot leaves the chat (#318).
	z.object({ kind: z.literal('bridgeRemoved') }),
	// In each portal room of a bridge that is being removed, before the bridge bot and the ghosts
	// leave it: the room stays with its history, and no longer crosses (#318).
	z.object({ kind: z.literal('portalRoomUnbridged') }),
	z.object({ kind: z.literal('noLink'), tenant: z.string().nullable() }),
	z.object({ kind: z.literal('unknownTenant'), tenants: z.array(z.string()) }),
	z.object({
		kind: z.literal('linked'),
		tenant: z.string(),
		linkKind: z.enum(LINK_KINDS),
		email: z.string()
	}),
	z.object({ kind: z.literal('cannotReceiveEvents'), tenant: z.string() }),
	// The link broke, why, and the sign-in URL that relinks it. A notice queued before it had a
	// reason broke at a refused refresh.
	z.object({
		kind: z.literal('linkBroken'),
		tenant: z.string(),
		url: z.string(),
		reason: z.enum(LINK_BREAK_REASONS).default('SIGN_IN_REQUIRED')
	}),
	z.object({ kind: z.literal('chatUsage') }),
	z.object({ kind: z.literal('groupChatNotYet') }),
	// The address the user gave: a display name never waits in the database.
	z.object({ kind: z.literal('chatOpened'), email: z.string() }),
	z.object({ kind: z.literal('chatUnsupported'), email: z.string() }),
	z.object({ kind: z.literal('chatFailed'), email: z.string() }),
	z.object({ kind: z.literal('chatLinkBroken'), email: z.string(), tenant: z.string() }),
	// The chat's portal room got encrypted, which the bridge relays no more (#12).
	z.object({ kind: z.literal('chatEncrypted'), email: z.string() }),
	// In reply to a message of a portal room that did not reach Teams, or may have.
	z.object({ kind: z.literal('sendFailed') }),
	z.object({ kind: z.literal('sendUnsupported') }),
	z.object({ kind: z.literal('sendUnknown') }),
	// In reply to a message none of the sender's links sent, while one was broken. A group's other
	// members read it: it names no tenant, and points to the sign-in URL, a secret of the bridge
	// bot's direct chat with the sender, without carrying it.
	z.object({ kind: z.literal('sendLinkBroken') }),
	// In reply to an image larger than the bridge sends to Teams, in megabytes, while the bridge
	// admin turned file URLs off. The homeserver outbox reads back every notice it keeps: a kind
	// stays while a row may hold it.
	z.object({ kind: z.literal('imageTooLarge'), maxMegabytes: z.number().int().positive() }),
	// In reply to a file, a video or a sound, while the bridge admin turned file URLs off.
	z.object({ kind: z.literal('fileNotSent') }),
	// After what crossed of a Teams message, or alone when nothing did.
	z.object({ kind: z.literal('imagesNotShown'), count: z.number().int().positive() }),
	z.object({ kind: z.literal('attachmentsNotShown') }),
	z.object({ kind: z.literal('reactionNotSent') }),
	z.object({ kind: z.literal('reactionNotTakenBack') }),
	// In reply to a message the bridge sent to Teams, which an internal user edited or deleted in
	// Twake Chat, or to a message of a type the bridge does not carry (#11).
	z.object({ kind: z.literal('editNotSent') }),
	z.object({ kind: z.literal('deletionNotSent') }),
	z.object({ kind: z.literal('messageNotSent') }),
	// In reply to a Teams message whose writer edited it in a way the portal room cannot show (#11).
	z.object({ kind: z.literal('editNotShown') }),
	// A portal room's first message, before its history: what does not cross (#11).
	z.object({ kind: z.literal('openingNotice') }),
	// Once the bridge revoked an invite into a portal room that it did not send (#12).
	z.object({ kind: z.literal('inviteRevoked') }),
	// Once the bridge found a portal room encrypted, after which it relays the room no more (#12).
	z.object({ kind: z.literal('roomEncrypted') }),
	// In the bot's direct chat with a user who invited a ghost into a room the bridge did not
	// create, which the ghost declines (#12).
	z.object({ kind: z.literal('ghostInviteDeclined') }),
	// In the portal room of a licensed account's 1:1, once the Teams user it is with has a 1:1 with
	// one of the internal user's guest accounts too (#40): that account's tenant, and the link to
	// that chat's portal room. It names no one, since a display name never waits in the database.
	z.object({ kind: z.literal('guestAccountRoom'), tenant: z.string(), url: z.string() })
]);

export type Notice = z.infer<typeof noticeSchema>;

// A notice that names a message's content: the files of a Teams message that did not cross, one
// name at least. The bridge bot posts it at once, and the database never holds it: the homeserver
// outbox, which keeps a notice until the homeserver took it, takes a Notice only.
export interface ContentNotice {
	readonly kind: 'filesNotShown';
	readonly names: readonly string[];
}

const ACCOUNT_KINDS: Readonly<Record<LinkKind, string>> = {
	guest: 'compte invité',
	licensed: 'compte sous licence'
};

const HELP = [
	'Commandes de la passerelle Teams :',
	'• link : renvoie vos adresses de connexion, pour chaque tenant sans liaison active',
	'• unlink [<tenant>] : supprime votre liaison avec ce tenant, ou toutes vos liaisons',
	'• status : donne l’état de vos liaisons, tenant par tenant',
	'• chat <email> [<email> ...] : ouvre une discussion Teams avec ces personnes',
	'• help : affiche cette aide'
].join('\n');

export function renderNotice(notice: Notice | ContentNotice): string {
	switch (notice.kind) {
		case 'help':
			return HELP;
		case 'unencryptedDirectChat':
			return 'Le bot de la passerelle ne peut pas lire les messages de la discussion directe chiffrée de bout en bout où vous l’avez invité : il lit vos commandes ici. Envoyez help pour les voir.';
		case 'unknownCommand':
			return 'Commande inconnue. Envoyez help pour voir les commandes.';
		case 'notOnAllowlist':
			return 'Votre compte n’est pas sur la liste d’autorisation de la passerelle : demandez à l’administrateur de la passerelle de vous y ajouter.';
		case 'signInUrls':
			return [
				'Pour lier vos comptes Teams, ouvrez l’adresse de chaque tenant et connectez-vous :',
				...notice.urls.map(({ tenant, url }) => `• ${tenant} : ${url}`)
			].join('\n');
		case 'firstSignInUrls':
			return renderFirstSignInUrls(notice.urls);
		case 'addedSignInUrls':
			return renderAddedSignInUrls(notice.urls);
		case 'allLinked':
			return 'Chacun de vos tenants a déjà une liaison active : envoyez status pour les voir.';
		case 'linkStatus':
			return [
				'État de vos liaisons :',
				...notice.tenants.map(({ tenant, linkKind, broken, receivesEvents }) => {
					if (linkKind === null) return `• ${tenant} : aucune`;
					if (broken) {
						return `• ${tenant} : rompue (${ACCOUNT_KINDS[linkKind]}), envoyez link pour la rétablir`;
					}
					const active = `• ${tenant} : active (${ACCOUNT_KINDS[linkKind]})`;
					return receivesEvents ? active : `${active}, sans réception des messages Teams`;
				})
			].join('\n');
		case 'unlinked':
			return `${notice.tenants.length > 1 ? 'Liaisons supprimées' : 'Liaison supprimée'} : ${notice.tenants.join(', ')}.`;
		case 'linksEndedByAllowlist':
			return renderLinksEndedByAllowlist(notice.tenants);
		case 'bridgeRemoved':
			return 'La passerelle entre Twake Chat et Microsoft Teams est supprimée : plus aucune liaison avec Teams n’est possible, et la passerelle n’agit plus dans Teams en votre nom. Vos salons reliés à des discussions Teams restent ici avec leur historique, mais ce qui s’y écrit n’arrive plus dans Teams. Je quitte cette discussion : je ne répondrai plus à vos commandes.';
		case 'portalRoomUnbridged':
			return 'La passerelle entre Twake Chat et Microsoft Teams est supprimée : ce salon n’est plus relié à sa discussion Teams. Ce qui s’y écrit n’arrive plus dans Teams, et les messages de Teams n’y arrivent plus. Le salon et son historique restent ici ; les personnes de Teams et le bot de la passerelle le quittent.';
		case 'noLink':
			return notice.tenant === null
				? 'Vous n’avez aucune liaison.'
				: `Vous n’avez pas de liaison avec ${notice.tenant}.`;
		case 'unknownTenant':
			return `Aucun de vos tenants ne porte ce nom. Vos tenants : ${notice.tenants.join(', ')}.`;
		case 'linked':
			return `Liaison établie avec ${notice.tenant} : la passerelle agit dans Teams par votre ${ACCOUNT_KINDS[notice.linkKind]} ${notice.email}.`;
		case 'cannotReceiveEvents':
			return `${notice.tenant} : ce compte Teams ne permet pas de recevoir les messages Teams ; ils n’arriveront pas dans Twake Chat.`;
		case 'linkBroken':
			return [
				notice.reason === 'QUOTA_REACHED'
					? `Votre liaison avec ${notice.tenant} est rompue : Teams refuse d’envoyer à la passerelle les messages de vos discussions Teams, comme il le fait quand un quota de Microsoft est atteint, pour votre compte ou pour ${notice.tenant}. Prévenez l’administrateur du tenant ${notice.tenant} ; une fois le quota libéré, ouvrez cette adresse et connectez-vous, et les messages Teams reçus entre-temps arriveront ensuite :`
					: `Votre liaison avec ${notice.tenant} est rompue : Microsoft ne laisse plus la passerelle agir par votre compte Teams. Pour la rétablir, ouvrez cette adresse et connectez-vous ; les messages Teams reçus entre-temps arriveront ensuite :`,
				`• ${notice.tenant} : ${notice.url}`
			].join('\n');
		case 'chatUsage':
			return 'Indiquez l’adresse de la personne : chat <email>.';
		case 'groupChatNotYet':
			return 'Les discussions de groupe ne sont pas encore disponibles : indiquez une seule adresse.';
		case 'chatOpened':
			return `La discussion Teams avec ${notice.email} est prête : écrivez-lui dans le salon qui porte son nom.`;
		case 'chatUnsupported':
			return `La passerelle ne peut pas ouvrir de discussion Teams avec ${notice.email} depuis Twake Chat : demandez à cette personne de vous écrire depuis Teams, la discussion apparaîtra alors ici.`;
		case 'chatFailed':
			return `La passerelle n’a pas pu ouvrir la discussion Teams avec ${notice.email} : réessayez plus tard.`;
		case 'chatEncrypted':
			return `Le salon de votre discussion Teams avec ${notice.email} est chiffré de bout en bout : la passerelle ne le relaie plus.`;
		case 'guestAccountRoom':
			return [
				`Une autre discussion Teams avec cette personne passe par votre ${ACCOUNT_KINDS.guest} chez ${notice.tenant}, dans ce salon : ${notice.url}`,
				`Ce salon-ci reste relié à l’ancienne discussion, celle de votre ${ACCOUNT_KINDS.licensed}.`
			].join('\n');
		case 'chatLinkBroken':
			return `La passerelle n’a pas pu ouvrir la discussion Teams avec ${notice.email} : votre liaison avec ${notice.tenant} est rompue. Pour la rétablir, ouvrez l’adresse de connexion envoyée plus haut, ou envoyez link pour en recevoir une ; demandez ensuite cette discussion à nouveau.`;
		case 'sendFailed':
			return 'Ce message n’a pas pu être envoyé dans Teams.';
		case 'sendUnsupported':
			return 'Ce message n’a pas été envoyé : votre compte Teams ne permet pas à la passerelle d’envoyer des messages.';
		case 'sendUnknown':
			return 'Teams n’a pas confirmé ce message : vérifiez dans Teams s’il est arrivé. La passerelle ne le renvoie pas, pour ne pas le doubler.';
		case 'sendLinkBroken':
			return 'Ce message n’a pas été envoyé dans Teams : votre liaison est rompue. Pour la rétablir, ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link ; renvoyez ensuite ce message.';
		case 'imageTooLarge':
			return `Cette image n’a pas été envoyée dans Teams : elle dépasse ${notice.maxMegabytes} Mo, la taille que la passerelle peut y envoyer.`;
		case 'fileNotSent':
			return 'Ce fichier n’a pas été envoyé dans Teams : la passerelle n’y envoie pas de fichiers.';
		case 'imagesNotShown':
			return notice.count === 1
				? 'Une image envoyée dans Teams n’a pas pu être transmise : ouvrez Teams pour la voir.'
				: `${notice.count} images envoyées dans Teams n’ont pas pu être transmises : ouvrez Teams pour les voir.`;
		case 'filesNotShown':
			return notice.names.length === 1
				? `Le fichier ${quoteNames(notice.names)}, envoyé dans Teams, n’a pas pu être transmis : ouvrez Teams pour le voir.`
				: `Les fichiers ${quoteNames(notice.names)}, envoyés dans Teams, n’ont pas pu être transmis : ouvrez Teams pour les voir.`;
		case 'attachmentsNotShown':
			return 'Un élément d’un message envoyé dans Teams, une carte par exemple, ne peut pas être affiché ici : ouvrez Teams pour le voir.';
		case 'reactionNotSent':
			return 'Votre réaction à ce message n’a pas pu être transmise à Teams.';
		case 'reactionNotTakenBack':
			return 'Votre réaction à ce message n’a pas pu être retirée dans Teams : retirez-la depuis Teams.';
		case 'editNotSent':
			return 'Votre modification n’a pas été transmise à Teams : vos interlocuteurs Teams voient ce message tel que vous l’avez envoyé.';
		case 'deletionNotSent':
			return 'Ce message n’a pas été supprimé dans Teams : vos interlocuteurs Teams le voient toujours.';
		case 'messageNotSent':
			return 'Ce message n’a pas été envoyé dans Teams : la passerelle n’y transmet pas ce type de message.';
		case 'editNotShown':
			return 'Ce message a été modifié dans Teams, mais la modification ne peut pas être affichée ici : ouvrez Teams pour la voir.';
		case 'openingNotice':
			return 'Ce salon est relié à une discussion Microsoft Teams. Ne passent pas d’un côté à l’autre : la mise en forme du texte, les anciens messages de la discussion Teams, les modifications et suppressions faites ici, les sondages, autocollants et localisations, ni les cartes et autres éléments propres à Teams.';
		case 'inviteRevoked':
			return 'Invitation retirée : seule la passerelle invite dans ce salon, et seulement les personnes de la discussion Teams à laquelle il est relié.';
		case 'roomEncrypted':
			return 'Ce salon est désormais chiffré de bout en bout : la passerelle ne peut plus lire ses messages, et ne relaie plus cette discussion avec Microsoft Teams, dans un sens comme dans l’autre.';
		case 'ghostInviteDeclined':
			return 'Une personne de Microsoft Teams ne peut pas être invitée : pour lui écrire, envoyez ici chat <email>.';
	}
}

// What a link lets the bridge do in the user's name, then each tenant's sign-in URL on a line of
// its own, which stays valid until the tenant is linked.
function renderFirstSignInUrls(urls: SignInUrls): string {
	const several = urls.length > 1;
	return [
		'Bonjour, je suis le bot de la passerelle Teams, qui relie Twake Chat à vos comptes Teams. Vous êtes sur la liste d’autorisation de la passerelle : vous pouvez lier vos comptes. Une fois un compte lié, la passerelle agit dans Teams en votre nom : elle lit vos discussions Teams pour les afficher ici, y envoie vos messages et en ouvre de nouvelles quand vous le demandez. Vous pouvez mettre fin à une liaison à tout moment en m’envoyant unlink.',
		several
			? 'Pour lier vos comptes Teams, ouvrez l’adresse de chaque tenant et connectez-vous :'
			: 'Pour lier votre compte Teams, ouvrez l’adresse du tenant et connectez-vous :',
		...urls.map(({ tenant, url }) => `• ${tenant} : ${url}`),
		`${several ? 'Ces adresses restent valables tant que le compte du tenant n’est pas lié' : 'Cette adresse reste valable tant que le compte n’est pas lié'}. Envoyez help pour voir les commandes.`
	].join('\n');
}

// Why the user hears from the bot again, then the sign-in URL of each tenant added.
function renderAddedSignInUrls(urls: SignInUrls): string {
	return [
		urls.length > 1
			? 'Votre accès à la passerelle Teams a changé. Pour lier vos comptes Teams des tenants suivants, ouvrez l’adresse de connexion de chacun et connectez-vous :'
			: 'Votre accès à la passerelle Teams a changé. Pour lier votre compte Teams du tenant suivant, ouvrez son adresse de connexion et connectez-vous :',
		...urls.map(({ tenant, url }) => `• ${tenant} : ${url}`)
	].join('\n');
}

// The links the allowlist no longer allows, by their tenants, in the order of their names: those
// the bridge no longer declares have no name to give, and are counted together last, as "Contoso
// et un tenant retiré de la passerelle".
function renderLinksEndedByAllowlist(tenants: readonly (string | null)[]): string {
	const named = [...new Set(tenants.filter((tenant) => tenant !== null))].sort((one, other) =>
		one.localeCompare(other, 'fr')
	);
	const removed = tenants.filter((tenant) => tenant === null).length;
	const removedLabel =
		removed === 1
			? 'un tenant retiré de la passerelle'
			: `${removed} tenants retirés de la passerelle`;
	const list = new Intl.ListFormat('fr', { type: 'conjunction' }).format(
		removed === 0 ? named : [...named, removedLabel]
	);
	const several = tenants.length > 1;
	return [
		`La liste d’autorisation de la passerelle ne permet plus ${several ? 'vos liaisons' : 'votre liaison'} avec ${list} :`,
		`${several ? 'elles ont pris fin' : 'elle a pris fin'}, et la passerelle n’agit plus dans Teams en votre nom ${several ? 'dans ces tenants' : 'dans ce tenant'}.`,
		'Si c’est une erreur, demandez à l’administrateur de la passerelle.'
	].join(' ');
}

// The names between French quotation marks, in the order given: « a », « b » et « c ».
function quoteNames(names: readonly string[]): string {
	return new Intl.ListFormat('fr', { type: 'conjunction' }).format(
		names.map((name) => `« ${name} »`)
	);
}

// A notice read back from the database is checked like any external data.
export function parseNotice(value: unknown): Notice | null {
	const parsed = noticeSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}
