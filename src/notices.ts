import { z } from 'zod';

// The one catalogue of what the bridge writes in Matrix: in French, the internal users' language,
// with the glossary's French terms. Command names stay short English words.

export const COMMAND_NAMES = ['link', 'unlink', 'status', 'chat', 'help'] as const;

export type CommandName = (typeof COMMAND_NAMES)[number];

const noticeSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('help') }),
	z.object({ kind: z.literal('unknownCommand') }),
	z.object({ kind: z.literal('commandNotAvailableYet'), command: z.enum(COMMAND_NAMES) })
]);

export type Notice = z.infer<typeof noticeSchema>;

const HELP = [
	'Commandes de la passerelle Teams :',
	'• link : renvoie vos adresses de connexion, pour chaque tenant sans liaison active',
	'• unlink [<tenant>] : supprime votre liaison avec ce tenant, ou toutes vos liaisons',
	'• status : donne l’état de vos liaisons, tenant par tenant',
	'• chat <email> [<email> ...] : ouvre une discussion Teams avec ces personnes',
	'• help : affiche cette aide'
].join('\n');

export function renderNotice(notice: Notice): string {
	switch (notice.kind) {
		case 'help':
			return HELP;
		case 'unknownCommand':
			return 'Commande inconnue. Envoyez help pour voir les commandes.';
		case 'commandNotAvailableYet':
			return `La commande ${notice.command} n’est pas encore disponible.`;
	}
}

// A notice read back from the database is checked like any external data.
export function parseNotice(value: unknown): Notice | null {
	const parsed = noticeSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}
