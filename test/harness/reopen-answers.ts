// What the bridge bot answers to the reopen command, in French, the bridge's language by default, and
// the messages the bridge writes in the internal user's name when they give no words of their own.

export const FIRST_MESSAGE =
	'Bonjour, je vous écris désormais depuis cette discussion : merci de me répondre ici.';

export const LAST_MESSAGE =
	'Bonjour, je ne lirai bientôt plus cette discussion. Je viens de vous écrire dans une nouvelle : merci de m’y répondre.';

// French groups the digits of a number with a narrow no-break space.
export const REOPEN_USAGE =
	'Envoyez reopen pour voir les discussions que vos comptes invités peuvent reprendre. Répondez ensuite par reopen yes, par reopen suivi de numéros, ou, pour changer un message, par reopen new <texte> ou reopen old <texte>, en 1\u202f000 caractères au plus.';

export const NOTHING_TO_REOPEN = 'Vous n’avez aucune discussion à rouvrir par un compte invité.';

export interface ExpectedOffer {
	// Each chat as the offer names it: the person's name, and their tenant's in brackets.
	readonly chats: readonly string[];
	readonly firstMessage?: string;
	// Null when the link of the licensed account is broken, which writes no more in the old chats.
	readonly lastMessage?: string | null;
	readonly lost?: readonly string[];
}

export function makeOffer({
	chats,
	firstMessage = FIRST_MESSAGE,
	lastMessage = LAST_MESSAGE,
	lost = []
}: ExpectedOffer): string {
	const isAlone = chats.length === 1;
	return [
		isAlone
			? 'La passerelle peut rouvrir cette discussion par votre compte invité :'
			: `La passerelle peut rouvrir ces ${String(chats.length)} discussions par vos comptes invités :`,
		...chats.map((chat, index) => `${String(index + 1)}. ${chat}`),
		'',
		`Dans la nouvelle discussion, elle écrira en votre nom : « ${firstMessage} »`,
		lastMessage === null
			? 'Elle n’écrira rien dans l’ancienne : la liaison de votre compte sous licence est rompue.'
			: `Puis, dans l’ancienne : « ${lastMessage} »`,
		'',
		'Rien n’est encore envoyé. Répondez dans les 15 minutes qui suivent :',
		isAlone
			? '• reopen yes : rouvre cette discussion'
			: '• reopen yes : rouvre toutes ces discussions',
		...(isAlone ? [] : ['• reopen 1 2 : ne rouvre que les discussions de ces numéros']),
		'• reopen new <texte> : remplace le message de la nouvelle discussion',
		...(lastMessage === null ? [] : ['• reopen old <texte> : remplace celui de l’ancienne']),
		'',
		'Vos groupes ne sont pas repris : demandez à un partenaire d’y ajouter votre compte invité.',
		...makeLostLine(lost)
	].join('\n');
}

export function makeNothingToReopen(lost: readonly string[]): string {
	return [NOTHING_TO_REOPEN, ...makeLostLine(lost)].join('\n');
}

function makeLostLine(lost: readonly string[]): readonly string[] {
	return lost.length === 0
		? []
		: [`Aucun de vos comptes invités ne permet de reprendre : ${lost.join(', ')}.`];
}

export function makeStarted(count: number): string {
	return count === 1
		? 'La passerelle rouvre cette discussion : je vous réponds dès que c’est fait.'
		: `La passerelle rouvre ${String(count)} discussions : je vous réponds dès que c’est fait.`;
}

export function makeRunning(left: number): string {
	return `La passerelle rouvre déjà vos discussions, il en reste ${String(left)} : je vous réponds dès que c’est fait.`;
}

export function makeWrongNumber(count: number): string {
	return `L’un de ces numéros n’est pas dans la liste : répondez par des numéros de 1 à ${String(count)}, ou par reopen yes.`;
}

export function makeReopened(count: number): string {
	return count === 1
		? 'Une discussion continue par votre compte invité, dans son nouveau salon.'
		: `${String(count)} discussions continuent par vos comptes invités, chacune dans son nouveau salon.`;
}

export function makeNotOpened(chats: readonly string[]): string {
	return `Non rouvertes : ${chats.join(', ')}. Envoyez de nouveau reopen pour réessayer.`;
}

export function makeNotTold(chats: readonly string[]): string {
	return `Rouvertes, mais votre premier message n’est pas arrivé dans Teams, ou Teams ne l’a pas confirmé : ${chats.join(', ')}. Écrivez dans leur nouveau salon : rien n’a encore prévenu ces personnes que la discussion continue là.`;
}
