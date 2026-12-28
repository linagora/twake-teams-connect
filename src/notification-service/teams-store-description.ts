import type { TeamsStorePages } from './config.js';
import type { TeamsAppLanguage } from './product/activity-types.js';

export interface TeamsAppDescription {
	readonly short: string;
	readonly full: string;
}

// What the Teams Store shows of its Teams app, whose rules bound these texts (Teams Store validation
// guidelines, updated 2026-10-23, read 2026-12-26): a short description of one sentence, without the
// app's name; a full one, in Markdown and within 500 words, that says whom the app is for, what it
// does, the limits of its notifications, the accounts and the paid subscription it needs, what an
// administrator does first, its languages and whom to ask; Teams called "Microsoft Teams" the first
// time; the same content in each language, and the same texts in the listing.
const SHORT: Readonly<Record<TeamsAppLanguage, string>> = {
	en: 'Chat with colleagues who work outside Microsoft Teams, without leaving it.',
	fr: 'Écrivez aux collègues qui travaillent hors de Microsoft Teams, sans le quitter.'
};

const FULL: Readonly<Record<TeamsAppLanguage, (pages: TeamsStorePages) => readonly string[]>> = {
	en: ({ supportUrl, adminGuideUrl }) => [
		'Twake Chat works with Microsoft Teams: without leaving Teams, you chat with the colleagues who use Twake Chat, LINAGORA’s Open Source chat. It is for people who work in Teams, in an organization where others work in Twake Chat.',
		'',
		'**In Teams, you can:**',
		'',
		'- read and write in your one-to-one and group chats of Twake Chat, in a tab;',
		'- get a notification in your activity feed when someone writes to you or invites you;',
		'- open the chat straight from its notification.',
		'',
		'These notifications have two limits: you get ten a minute at most, and a chat that you muted in Twake Chat sends one only when someone mentions you there.',
		'',
		'**You need:**',
		'',
		'- a work or school account in Microsoft Teams;',
		'- a Twake Chat account, which your organization gives you;',
		'- an organization with a paid Twake Chat subscription, which LINAGORA has connected to this app.',
		'',
		'**First, your administrator:**',
		'',
		'1. asks LINAGORA to connect your Microsoft 365 tenant to your organization’s Twake Chat;',
		'2. allows the app in the Teams admin center, where it stays blocked until then, gives consent for everyone and installs it for the people who need it.',
		'',
		`[The administrators’ page](${adminGuideUrl}) gives each step.`,
		'',
		'This app is available in English and in French.',
		'',
		`Your organization is not connected yet, or you need help? [Contact LINAGORA](${supportUrl}).`
	],
	fr: ({ supportUrl, adminGuideUrl }) => [
		'Twake Chat fonctionne avec Microsoft Teams : sans quitter Teams, vous discutez avec les collègues qui utilisent Twake Chat, la messagerie Open Source de LINAGORA. L’application s’adresse à ceux qui travaillent dans Teams, dans une organisation où d’autres travaillent dans Twake Chat.',
		'',
		'**Dans Teams, vous pouvez :**',
		'',
		'- lire et écrire dans vos discussions Twake Chat, à deux ou en groupe, dans un onglet ;',
		'- recevoir une notification dans votre activité quand on vous écrit ou vous invite ;',
		'- ouvrir la discussion directement depuis sa notification.',
		'',
		'Ces notifications ont deux limites : vous en recevez dix par minute au plus, et une discussion que vous avez mise en sourdine dans Twake Chat n’en envoie que si quelqu’un vous y mentionne.',
		'',
		'**Il vous faut :**',
		'',
		'- un compte professionnel ou scolaire dans Microsoft Teams ;',
		'- un compte Twake Chat, que votre organisation vous donne ;',
		'- une organisation qui a un abonnement payant à Twake Chat, et que LINAGORA a reliée à cette application.',
		'',
		'**D’abord, votre administrateur :**',
		'',
		'1. demande à LINAGORA de relier votre tenant Microsoft 365 au Twake Chat de votre organisation ;',
		'2. autorise l’application dans le Centre d’administration Teams, où elle reste bloquée jusque-là, donne son consentement pour tout le monde et l’installe pour ceux qui en ont besoin.',
		'',
		`[La page des administrateurs](${adminGuideUrl}) donne chaque étape.`,
		'',
		'Cette application est disponible en anglais et en français.',
		'',
		`Votre organisation n’est pas encore reliée, ou vous avez besoin d’aide ? [Contactez LINAGORA](${supportUrl}).`
	]
};

export function makeTeamsStoreDescription(
	language: TeamsAppLanguage,
	pages: TeamsStorePages
): TeamsAppDescription {
	return { short: SHORT[language], full: FULL[language](pages).join('\n') };
}
