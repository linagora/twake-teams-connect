import type { FastifyRequest } from 'fastify';

import { acceptanceSchema } from '../agreement/record.js';
import { AGREEMENT_TEXTS, AGREEMENT_VERSION } from '../agreement/text.js';
import { describeAgreement, type AgreementView } from '../agreement/view.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findOrganizationBridge } from '../bridges/store.js';
import { recordAgreementAs, recordInvalidAgreement } from '../trace/changes.js';
import { recordChange } from '../trace/recording.js';
import { makeAuthor } from './author.js';

export interface AgreementChanges {
	// Accepts the agreement for the organization, as the person who asked. `body` is the request's as it
	// came: the version and the language of the text they read, what they are in their organization, and
	// the two boxes they ticked.
	acceptAgreement(
		request: FastifyRequest,
		organization: string,
		body: unknown
	): Promise<ConsoleAcceptance>;
}

export type ConsoleAcceptance =
	| { readonly kind: 'accepted'; readonly agreement: AgreementView }
	// The organization agreed already: a second acceptance changes nothing.
	| { readonly kind: 'exists' }
	| { readonly kind: 'invalid' }
	// The person read a text that is no longer the platform's: they read the new one first.
	| { readonly kind: 'other version' }
	// The organization has no bridge.
	| { readonly kind: 'not found' };

export function makeAgreementChanges(bridges: BridgeRunnerDeps): AgreementChanges {
	return {
		acceptAgreement: async (request, organization, body) => {
			const author = makeAuthor(request);
			const bridge = await findOrganizationBridge(bridges.database, organization);
			if (bridge === null) {
				await recordChange(bridges, author, {
					action: 'agreement.accept',
					organizationId: organization,
					targets: [],
					outcome: 'not found'
				});
				return { kind: 'not found' };
			}
			const accepted = acceptanceSchema.safeParse(body);
			if (!accepted.success || accepted.data.version !== AGREEMENT_VERSION) {
				await recordInvalidAgreement(bridges, author, bridge.id);
				return { kind: accepted.success ? 'other version' : 'invalid' };
			}
			const { version, language, position } = accepted.data;
			const result = await recordAgreementAs(bridges, author, bridge.id, {
				form: 'online',
				version,
				language,
				text: AGREEMENT_TEXTS[language],
				position,
				acceptedAt: new Date()
			});
			switch (result.kind) {
				case 'recorded':
					return { kind: 'accepted', agreement: describeAgreement(result.agreement) };
				case 'exists':
				case 'not found':
					return { kind: result.kind };
			}
		}
	};
}
