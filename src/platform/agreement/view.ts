import { readAuthor } from '../trace/store.js';
import type { AgreementRow } from './store.js';
import {
	AGREEMENT_TEXTS,
	AGREEMENT_VERSION,
	type AgreementLanguage,
	type AgreementText
} from './text.js';

// The agreement of a bridge, as the admin API and Twake Pro tell it: the text to accept, or what was
// accepted, by whom and when.
export type AgreementView =
	| {
			readonly state: 'to accept';
			readonly version: string;
			readonly texts: Readonly<Record<AgreementLanguage, AgreementText>>;
	  }
	| {
			readonly state: 'accepted';
			readonly acceptedAt: string;
			// The address of the person who accepted online, or the name of the person who signed on paper.
			readonly acceptedBy: string;
			readonly position: string;
			// The text as it was accepted online, all three null for an agreement signed on paper.
			readonly version: string | null;
			readonly language: AgreementLanguage | null;
			readonly text: AgreementText | null;
	  };

export function describeAgreement(agreement: AgreementRow | null): AgreementView {
	if (agreement === null) {
		return { state: 'to accept', version: AGREEMENT_VERSION, texts: AGREEMENT_TEXTS };
	}
	return {
		state: 'accepted',
		acceptedAt: agreement.acceptedAt.toISOString(),
		acceptedBy: agreement.signatory ?? readAddress(agreement),
		position: agreement.position,
		version: agreement.version,
		language: agreement.language,
		text: agreement.text
	};
}

function readAddress(agreement: AgreementRow): string {
	const author = readAuthor(agreement);
	if (author.kind !== 'person') throw new Error('Nobody accepted the agreement');
	return author.email;
}
