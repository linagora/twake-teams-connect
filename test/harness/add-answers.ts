// What the bridge bot answers to the add command, in French, the bridge's language by default: the
// answers that name the address the internal user gave, the group the person is in or is added to,
// and the groups the bot lists when it asks which one.

export const ADD_USAGE = 'Indiquez l’adresse de la personne : add <email>.';

export const ADD_NO_GROUP =
	'Vous ne faites partie d’aucun groupe relié à une discussion Microsoft Teams : il n’y a aucun groupe où ajouter cette personne. Pour en lancer un, envoyez chat <email> <email> ... avec plusieurs adresses.';

// The question: its first line names the address, then one line for each group, in the order the
// bridge kept, numbered from 1.
export function makeWhichGroupAnswer(email: string, lines: readonly string[]): string {
	return [
		`À quel groupe faut-il ajouter ${email} ? Répondez par son numéro dans les 15 minutes qui suivent :`,
		...lines.map((line, index) => `${String(index + 1)}. ${line}`)
	].join('\n');
}

export function makeWrongNumberAnswer(count: number): string {
	return `Aucun groupe ne porte ce numéro : répondez par un numéro de 1 à ${String(count)}, ou envoyez une autre commande.`;
}

export const ADD_GROUP_GONE =
	'Ce groupe n’est plus relié à une discussion Microsoft Teams. Répondez par le numéro d’un autre groupe, ou envoyez de nouveau add <email>.';

export function makeAddedAnswer(email: string, group: string): string {
	return `${email} fait maintenant partie du groupe « ${group} » : la personne voit les messages envoyés à partir de maintenant, pas les précédents.`;
}

export function makeAlreadyAnswer(email: string, group: string): string {
	return `${email} fait déjà partie du groupe « ${group} » : il n’y a rien à ajouter.`;
}

export function makeUnreachableAnswer(email: string): string {
	return `La passerelle ne peut pas ajouter ${email} : le compte Teams qui l’ajouterait ne trouve personne à cette adresse. Ajoutez cette personne depuis Teams.`;
}

export function makeRefusedAnswer(email: string): string {
	return `Teams n’a pas ajouté ${email} au groupe, ou ne le permet pas à votre compte. Ajoutez cette personne depuis Teams.`;
}

export function makeFailedAnswer(email: string): string {
	return `La passerelle n’a pas pu ajouter ${email} au groupe : réessayez plus tard.`;
}

// What the answer for a broken link holds whichever the address, to wait for it among the bot's
// messages, which the notice of the break itself comes before.
export const ADD_LINK_BROKEN_ANSWER =
	/^La passerelle n’a pas pu ajouter .+ au groupe : votre liaison/;

export function makeLinkBrokenAnswer(email: string): string {
	return `La passerelle n’a pas pu ajouter ${email} au groupe : votre liaison est rompue. Pour la rétablir, ouvrez l’adresse de connexion envoyée plus haut, ou envoyez link pour en recevoir une ; demandez ensuite cet ajout à nouveau.`;
}

// What the bot answers to a text that names no command.
export const UNKNOWN_COMMAND = 'Commande inconnue. Envoyez help pour voir les commandes.';
