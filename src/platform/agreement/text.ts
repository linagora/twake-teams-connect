// The languages that the agreement is written in, which a lawyer reads: a screen in another language
// shows the English one.
export const AGREEMENT_LANGUAGES = ['fr', 'en'] as const;
export type AgreementLanguage = (typeof AGREEMENT_LANGUAGES)[number];

// What a sponsor agrees to before LINAGORA links its people to Microsoft Teams: the customer's
// approval that Microsoft's API terms ask for (clause 3(b)(3)), and what becomes of the messages
// that the bridge copies.
export interface AgreementText {
	readonly title: string;
	// Whom the person who accepts commits.
	readonly commitment: string;
	readonly articles: readonly { readonly title: string; readonly text: string }[];
	// The sentence of each box that the person ticks.
	readonly confirmations: { readonly read: string; readonly authority: string };
}

// The version that a sponsor accepts from now on. It changes with any word of the texts below, which
// a test holds: an accepted text stays in the database as it was, under the version it had then.
export const AGREEMENT_VERSION = '2026-12-30';

const API_TERMS = 'https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use';

export const AGREEMENT_TEXTS: Readonly<Record<AgreementLanguage, AgreementText>> = {
	fr: {
		title: 'Accord pour relier Twake Chat à Microsoft Teams',
		commitment:
			'En acceptant, vous engagez votre organisation, titulaire de ses abonnements Microsoft 365, envers LINAGORA.',
		articles: [
			{
				title: 'Objet',
				text: 'Votre organisation autorise LINAGORA à relier Twake Chat et Microsoft Teams pour les personnes qu’elle désigne, et à l’accompagner dans son passage de l’un à l’autre, au rythme qu’elle fixe.'
			},
			{
				title: 'API de Microsoft',
				text: `Elle approuve pour cela l’utilisation des API de Microsoft, dont Microsoft Graph. Cet accord vaut approbation au sens de la clause 3(b)(3) des conditions d’utilisation des API Microsoft (${API_TERMS}).`
			},
			{
				title: 'Coexistence',
				text: 'Microsoft Teams et Twake Chat fonctionnent en même temps. Votre organisation peut arrêter à tout moment, pour une personne ou pour toutes.'
			},
			{
				title: 'Messages copiés',
				text: 'Les messages des discussions des personnes reliées sont copiés dans votre Twake Chat, pour les seuls participants de chaque discussion. LINAGORA ne les vend pas et ne les transmet à aucun tiers, hors son hébergeur. Un message supprimé dans Microsoft Teams y est supprimé tant que la personne reste reliée.'
			},
			{
				title: 'Conservation, restitution et effacement',
				text: 'À la fin de la liaison d’une personne ou du service, LINAGORA efface les accès à Microsoft et les identifiants techniques. Les messages copiés restent à votre organisation, qui peut en demander l’extraction ou l’effacement à tout moment.'
			},
			{
				title: 'Licences',
				text: 'Cet accord ne dispense d’aucune licence que Microsoft exigerait. Les personnes reliées gardent leur licence Microsoft Teams pendant le pilote. Votre organisation décide seule d’en rendre, après avoir reçu par écrit l’avis de LINAGORA sur les risques.'
			},
			{
				title: 'Informations exclues',
				text: 'Aucune information classifiée ni marquée Diffusion Restreinte ne s’échange dans une discussion reliée.'
			},
			{
				title: 'Durée',
				text: 'L’accord prend effet quand vous l’acceptez. Il prend fin avec le service, ou par un écrit de votre organisation, sans préavis.'
			}
		],
		confirmations: {
			read: 'J’ai lu cet accord.',
			authority:
				'J’ai le pouvoir d’engager mon organisation, titulaire de ses abonnements Microsoft 365.'
		}
	},
	en: {
		title: 'Agreement to link Twake Chat with Microsoft Teams',
		commitment:
			'By accepting, you commit your organization, which holds its Microsoft 365 subscriptions, to LINAGORA.',
		articles: [
			{
				title: 'Purpose',
				text: 'Your organization authorizes LINAGORA to link Twake Chat and Microsoft Teams for the people it designates, and to assist it as it moves from one to the other, at the pace it sets.'
			},
			{
				title: 'Microsoft’s APIs',
				text: `To this end, it approves the use of Microsoft’s APIs, Microsoft Graph included. This agreement is its approval within the meaning of clause 3(b)(3) of the Microsoft APIs Terms of Use (${API_TERMS}).`
			},
			{
				title: 'Coexistence',
				text: 'Microsoft Teams and Twake Chat run at the same time. Your organization may stop at any time, for one person or for all.'
			},
			{
				title: 'Copied messages',
				text: 'The messages of the linked people’s chats are copied to your Twake Chat, for the participants of each chat alone. LINAGORA does not sell them and passes them on to no third party, except its hosting provider. A message deleted in Microsoft Teams is deleted there as long as the person stays linked.'
			},
			{
				title: 'Retention, return and erasure',
				text: 'When a person’s link or the service ends, LINAGORA erases the access to Microsoft and the technical identifiers. The copied messages remain your organization’s, which may ask for their extraction or their erasure at any time.'
			},
			{
				title: 'Licences',
				text: 'This agreement exempts from no licence that Microsoft would require. Linked people keep their Microsoft Teams licence during the pilot. Your organization alone decides to give licences back, once it has received LINAGORA’s opinion on the risks in writing.'
			},
			{
				title: 'Excluded information',
				text: 'No information that is classified, or marked “Diffusion Restreinte”, is exchanged in a linked chat.'
			},
			{
				title: 'Duration',
				text: 'The agreement takes effect when you accept it. It ends with the service, or by a written notice from your organization, with immediate effect.'
			}
		],
		confirmations: {
			read: 'I have read this agreement.',
			authority:
				'I have the authority to commit my organization, which holds its Microsoft 365 subscriptions.'
		}
	}
};
