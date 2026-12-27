import { isDeepStrictEqual } from 'node:util';

import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import { allowlistSchema } from '../../config.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { computeBridgeState, type BridgeViewState } from '../bridges/states.js';
import { findOrganizationBridge, type BridgeRow } from '../bridges/store.js';
import type { ChangeIssue, ChangeResult } from '../bridges/tenants-and-allowlist.js';
import { organizationId } from '../config.js';
import { changeTenantsOrAllowlistAs } from '../trace/changes.js';
import { recordChange } from '../trace/recording.js';
import type { TraceAction, TraceAuthor } from '../trace/store.js';
import type { PersonListing } from './allowlist-people.js';
import { makeAuthor } from './author.js';

// What a console route does with an allowlist's entries: set one, or take one away. Each is made as
// the person who asked, through the admin API's change of an allowlist and its checks, and recorded
// in the trace, whatever it ends in. It answers once the bridge runs with the change.
export interface AllowlistChanges {
	// Adds the person of the Matrix account, or changes their entry. `values` is the request's body as
	// it came: an address and the ids of the tenants, each left out to keep the entry's own, or, for a
	// new one, the directory's address and every tenant. `fetchListing` asks the directory about the
	// person, which only an addition needs: the console takes the people of the allowlist from the
	// directory, so that it adds no one it does not list, and none when it cannot tell. An entry that
	// is on the allowlist is changed whatever the directory says, as one whose person left is.
	setAllowlistEntry(
		request: FastifyRequest,
		organization: string,
		matrixUserId: string,
		values: unknown,
		fetchListing: () => Promise<PersonListing>
	): Promise<AllowlistChange>;
	removeAllowlistEntry(
		request: FastifyRequest,
		organization: string,
		matrixUserId: string
	): Promise<AllowlistChange>;
}

// Why the bridge refused an entry, or a person chosen with a connection URL, in a word that the
// console words itself in each language, for the platform's own words are English: the admin API's
// issues are the bridge's checks, and none of them names a value. `email differs` is a chosen person's
// alone, whose entry has another address.
export const ISSUE_CODES = [
	'invalid email',
	'email taken',
	'email differs',
	'no tenant',
	'unknown tenant',
	'foreign account',
	'malformed',
	'other'
] as const;
export type IssueCode = (typeof ISSUE_CODES)[number];

export interface AllowlistIssue {
	readonly code: IssueCode;
}

// How a change of an entry ended. A change that stops at a step the bridge has, as its restart, may
// leave the allowlist saved, and the bridge starts again by itself: `isSaved` says whether it did.
export type AllowlistChange =
	// The bridge runs with the change. A change that changes nothing of a running bridge starts
	// nothing again, and says so.
	| { readonly kind: 'changed'; readonly hasChanged: boolean }
	| { readonly kind: 'invalid'; readonly issues: readonly AllowlistIssue[] }
	// The organization has no bridge, or the entry is not on the allowlist.
	| { readonly kind: 'not found' }
	| { readonly kind: 'not listed' }
	| { readonly kind: 'directory unavailable' }
	| { readonly kind: 'not running'; readonly state: BridgeViewState }
	| { readonly kind: 'failed'; readonly step: string; readonly isSaved: boolean };

// What the trace says of a change that the directory stopped, which could not tell whether it lists the
// people that the change would give access to.
export const DIRECTORY_FAILURE = {
	step: 'directory',
	reason: 'The directory did not answer'
} as const;
const ACTION: TraceAction = 'allowlist.set';

// An entry takes an address and the tenants' ids, each of them or none, and nothing else.
const entryValuesSchema = z.strictObject({
	email: z.string().trim().optional(),
	tenantIds: z.array(z.string()).optional()
});

// The bridge's checks speak English: each message that the checks of an allowlist and of the entry
// make which an entry's change can meet stands for a word, and a message that is none of them for
// `other`. The check of a Matrix account's form and of two entries for one account, which a change
// of one entry by its account cannot meet, are among the others.
const CODES_BY_MESSAGE: Readonly<Record<string, IssueCode>> = {
	'Not an email address': 'invalid email',
	'Two entries with the same email address': 'email taken',
	'Not the address of their entry': 'email differs',
	'No tenant': 'no tenant',
	'Names an undeclared tenant': 'unknown tenant',
	"Not an account of the organization's server": 'foreign account'
};

export function toIssueCode(message: string): IssueCode {
	return CODES_BY_MESSAGE[message] ?? 'other';
}

function toIssue({ message }: ChangeIssue): AllowlistIssue {
	return { code: toIssueCode(message) };
}

function isOnAllowlist(bridge: BridgeRow, matrixUserId: string): boolean {
	return allowlistSchema
		.parse(bridge.allowlist)
		.some((entry) => entry.matrixUserId === matrixUserId);
}

// Whether the allowlist the bridge has now is not the one it had before the change: a change that
// changes nothing of a running bridge starts nothing again, and a change that stops at its restart
// has saved the allowlist, where one that stops before has not.
function hasAllowlistChanged(before: BridgeRow, after: BridgeRow): boolean {
	return !isDeepStrictEqual(before.allowlist, after.allowlist);
}

export function makeAllowlistChanges(bridges: BridgeRunnerDeps): AllowlistChanges {
	const toChange = (result: ChangeResult): AllowlistChange => {
		switch (result.kind) {
			case 'changed':
				return { kind: 'changed', hasChanged: hasAllowlistChanged(result.before, result.bridge) };
			case 'not found':
				return { kind: 'not found' };
			case 'not running':
				return {
					kind: 'not running',
					state: computeBridgeState(
						result.bridge.state,
						bridges.processes.getStatus(result.bridge.id)
					)
				};
			case 'invalid':
				return { kind: 'invalid', issues: result.issues.map(toIssue) };
			case 'failed':
				return {
					kind: 'failed',
					step: result.step,
					isSaved: hasAllowlistChanged(result.before, result.bridge)
				};
		}
	};
	// A refusal that comes before the admin API's change is the change's record, as its own are: who
	// tried, and how it ended.
	const refuse = async (
		author: TraceAuthor,
		bridge: BridgeRow | null,
		organization: string,
		outcome: 'invalid' | 'not found' | 'failed',
		failure: { readonly step: string; readonly reason: string } | null = null
	): Promise<void> => {
		const named = organizationId.safeParse(organization);
		await recordChange(bridges, author, {
			action: ACTION,
			organizationId: bridge?.organizationId ?? (named.success ? named.data : null),
			targets: bridge === null ? [] : [{ kind: 'bridge', id: bridge.id, change: null }],
			outcome,
			...failure
		});
	};

	return {
		setAllowlistEntry: async (request, organization, matrixUserId, values, fetchListing) => {
			const author = makeAuthor(request);
			const bridge = await findOrganizationBridge(bridges.database, organization);
			if (bridge === null) {
				await refuse(author, null, organization, 'not found');
				return { kind: 'not found' };
			}
			const isEntry = isOnAllowlist(bridge, matrixUserId);
			const listing = isEntry ? null : await fetchListing();
			if (listing?.kind === 'unavailable') {
				await refuse(author, bridge, organization, 'failed', DIRECTORY_FAILURE);
				return { kind: 'directory unavailable' };
			}
			if (listing?.kind === 'not listed') {
				await refuse(author, bridge, organization, 'invalid');
				return { kind: 'not listed' };
			}
			const checked = entryValuesSchema.safeParse(values);
			if (!checked.success) {
				await refuse(author, bridge, organization, 'invalid');
				return { kind: 'invalid', issues: [{ code: 'malformed' }] };
			}
			return toChange(
				await changeTenantsOrAllowlistAs(bridges, author, bridge.id, {
					kind: 'entry',
					matrixUserId,
					entry: {
						email: checked.data.email ?? null,
						defaultEmail: listing?.mail ?? null,
						tenantIds: checked.data.tenantIds ?? null,
						mustBeOnAllowlist: isEntry
					}
				})
			);
		},
		removeAllowlistEntry: async (request, organization, matrixUserId) => {
			const author = makeAuthor(request);
			const bridge = await findOrganizationBridge(bridges.database, organization);
			if (bridge === null) {
				await refuse(author, null, organization, 'not found');
				return { kind: 'not found' };
			}
			if (!isOnAllowlist(bridge, matrixUserId)) {
				await refuse(author, bridge, organization, 'not found');
				return { kind: 'not found' };
			}
			return toChange(
				await changeTenantsOrAllowlistAs(bridges, author, bridge.id, {
					kind: 'entry',
					matrixUserId,
					entry: null
				})
			);
		}
	};
}
