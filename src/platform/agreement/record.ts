import { z } from 'zod';

import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findBridge, type BridgeRow } from '../bridges/store.js';
import type { TraceAuthor } from '../trace/store.js';
import { findAgreement, saveAgreement, type AgreementRow, type GivenAgreement } from './store.js';
import { AGREEMENT_LANGUAGES } from './text.js';

// A person's name, or what they are in their organization, as they write it, on one line.
const personText = z
	.string()
	.trim()
	.min(1)
	.max(200)
	.regex(/^\P{Cc}*$/u, 'Holds a control character');

// What accepts the agreement online: the text that was read, by its version and its language, what the
// person is, and the two boxes ticked. A box left out is no acceptance.
export const acceptanceSchema = z.strictObject({
	version: z.string(),
	language: z.enum(AGREEMENT_LANGUAGES),
	position: personText,
	hasRead: z.literal(true),
	mayCommit: z.literal(true)
});

// An agreement signed on paper, as LINAGORA records it. Its day is kept at noon in UTC, which is that
// very day in France and in its overseas territories alike.
export const signatureSchema = z
	.strictObject({
		signatory: personText,
		position: personText,
		signedOn: z.iso
			.date()
			.refine((day) => Date.parse(day) <= Date.now(), { error: 'Not a day that has come' })
	})
	.transform(({ signedOn, ...signed }): GivenAgreement => ({
		form: 'paper',
		...signed,
		acceptedAt: new Date(`${signedOn}T12:00:00Z`)
	}));

export type RecordedAgreement =
	| { readonly kind: 'recorded'; readonly bridge: BridgeRow; readonly agreement: AgreementRow }
	// The bridge has its agreement already, which nothing changes.
	| { readonly kind: 'exists'; readonly bridge: BridgeRow; readonly agreement: AgreementRow }
	| { readonly kind: 'not found' };

export async function recordAgreement(
	deps: Pick<BridgeRunnerDeps, 'database' | 'logger'>,
	author: TraceAuthor,
	bridgeId: string,
	given: GivenAgreement
): Promise<RecordedAgreement> {
	const bridge = await findBridge(deps.database, bridgeId);
	if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
	const saved = await saveAgreement(deps.database, author, bridge.id, given);
	if (saved === null) {
		const agreement = await findAgreement(deps.database, bridge.id);
		if (agreement === null) throw new Error('The agreement was neither saved nor found');
		return { kind: 'exists', bridge, agreement };
	}
	deps.logger.info(
		{
			bridge: bridge.id,
			organization: bridge.organizationId,
			form: saved.form,
			version: saved.version
		},
		'agreement recorded'
	);
	return { kind: 'recorded', bridge, agreement: saved };
}
