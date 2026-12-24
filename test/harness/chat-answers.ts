// What the bridge bot answers to the chat command, in French, the bridge's language by default: the
// answer once the chat is open or cannot be, naming the addresses the internal user gave.

export const CHAT_USAGE =
	'Indiquez l’adresse de la personne, ou celles de plusieurs personnes : chat <email> [<email> ...].';

export function makeOpenedAnswer(email: string): string {
	return `La discussion Teams avec ${email} est prête : écrivez-lui dans le salon qui porte son nom.`;
}

export function makeUnsupportedAnswer(email: string): string {
	return `La passerelle ne peut pas ouvrir de discussion Teams avec ${email} depuis Twake Chat : demandez à cette personne de vous écrire depuis Teams, la discussion apparaîtra alors ici.`;
}

export function makeGroupOpenedAnswer(emails: readonly string[]): string {
	return `La discussion Teams de groupe avec ${emails.join(', ')} est prête : écrivez-leur dans le salon qui porte leurs noms.`;
}

export function makeGroupUnsupportedAnswer(emails: readonly string[]): string {
	return `La passerelle ne peut pas ouvrir de discussion Teams de groupe avec ${emails.join(', ')} depuis Twake Chat : Teams ne trouve pas l’une de ces personnes, ou ne le permet pas à votre compte. Créez la discussion depuis Teams : elle apparaîtra ici avec son premier message.`;
}

export function makeGroupUnknownAnswer(emails: readonly string[]): string {
	return `Teams n’a pas confirmé la création de la discussion de groupe avec ${emails.join(', ')} : vérifiez dans Teams si elle existe. La passerelle ne la crée pas une seconde fois, pour ne pas la doubler.`;
}

export function makeGroupAllLinkedAnswer(emails: readonly string[]): string {
	return `Toutes ces personnes sont sur Twake Chat : ${emails.join(', ')}. Elles peuvent s’y écrire mutuellement, la passerelle n’a donc créé aucune discussion Teams de groupe.`;
}

export function makeGroupOpenedNoRoomAnswer(emails: readonly string[]): string {
	return `Teams a ouvert la discussion de groupe avec ${emails.join(', ')}, mais aucun salon n’y est relié : ces personnes sont toutes sur Twake Chat, où elles peuvent s’écrire mutuellement.`;
}

// What the bot's answer for a broken link holds whichever the chat, to wait for it.
export const LINK_BROKEN_ANSWER = /votre liaison avec .* est rompue/;

export function makeLinkBrokenAnswer(emails: readonly string[], tenant: string): string {
	return `La passerelle n’a pas pu ouvrir la discussion Teams avec ${emails.join(', ')} : votre liaison avec ${tenant} est rompue. Pour la rétablir, ouvrez l’adresse de connexion envoyée plus haut, ou envoyez link pour en recevoir une ; demandez ensuite cette discussion à nouveau.`;
}

export const GROUP_NO_LINK_ANSWER =
	'Aucune de vos liaisons n’atteint toutes ces personnes : la passerelle ne crée une discussion Teams de groupe que par une seule liaison, avec des personnes que celle-ci atteint. Aucune discussion n’a été créée. Créez la discussion depuis Teams : elle apparaîtra ici avec son premier message.';
