import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import { httpUrl, serverName } from '../../config.js';
import type { BridgeRunnerDeps, CreationRequest, CreationResult } from '../bridges/creation.js';
import { findOrganizationBridge, type BridgeRow } from '../bridges/store.js';
import { summarizeBridge } from '../bridges/summary.js';
import { toChangeIssue, type ChangeIssue } from '../bridges/tenants-and-allowlist.js';
import { runUntilSaved, type EndLogWords } from '../bridges/until-saved.js';
import { bridgeLanguage, organizationId } from '../config.js';
import type { ControlPlaneApi } from '../organizations/control-plane.js';
import { checkHomeserver } from '../organizations/homeserver.js';
import { createBridgeAs, recordInvalidCreation, startDeletionAs } from '../trace/changes.js';
import { recordChange } from '../trace/recording.js';
import type { TraceAuthor } from '../trace/store.js';
import { makeAgreementChanges, type AgreementChanges } from './agreement-changes.js';
import { makeAllowlistChanges, type AllowlistChanges } from './allowlist-changes.js';
import { makeAuthor } from './author.js';
import { readDeployments } from './deployments.js';
import {
	summarizeBridgeWithTenants,
	toConsoleBridge,
	toConsoleBridgeWithTenants,
	type ConsoleBridge,
	type ConsoleBridgeWithTenants
} from './organizations.js';
import { makeTenantChanges, type TenantChanges } from './tenant-changes.js';

// What a console route changes in the platform: each change takes the request of the caller who
// asked for it, makes the change as that caller and records it in the trace with them as its author,
// whatever its outcome (docs/decisions.md, 2026-12-20, #290). A route is given these and not the
// platform's own changes, whose author is a parameter that a route could get wrong
// (console/README.md).
export interface ConsoleChanges extends AgreementChanges, AllowlistChanges, TenantChanges {
	// Creates the bridge of an organization the control plane deploys, without tenants, so that it
	// waits for its home tenant. A creation asked again for a bridge that did not end resumes it with
	// the tenants it holds, which the console has no way to give. `values` is the request's body as
	// it came, which the change checks.
	createBridge(
		request: FastifyRequest,
		organization: string,
		values: unknown
	): Promise<ConsoleCreation>;
	// The same creation for the Twake dashboard, which is told the bridge with its tenants and is
	// answered once the creation it resumed is saved when that creation holds a home tenant, since
	// its registrations and its start take minutes: it goes on, and its record is written when it
	// ends.
	startBridgeCreation(
		request: FastifyRequest,
		organization: string,
		values: unknown
	): Promise<DashboardCreation>;
	// Deletes the bridge of an organization for the Twake dashboard, whatever the bridge's state and
	// whether the control plane still deploys the organization or not. It is answered once the bridge
	// is marked `deleting`, which does not wait for the bridge's other work: the steps go on after the
	// answer, in the bridge's turn, and the record is written when they end. A deletion that goes on is
	// told as it is, and run once.
	startBridgeDeletion(request: FastifyRequest, organization: string): Promise<DashboardDeletion>;
}

// How a deletion that the Twake dashboard asked for stands when it is answered: it goes on, from this
// ask or from an earlier one, or the organization has no bridge to delete.
export type DashboardDeletion =
	| { readonly kind: 'going on'; readonly bridge: ConsoleBridgeWithTenants }
	| { readonly kind: 'not found' };

// How a creation ended, with the bridge as `Bridge` tells it. A creation that stops at the
// homeserver or at the control plane stops before any step of the platform's own, and has no
// bridge.
export type ConsoleCreation<Bridge extends ConsoleBridge = ConsoleBridge> =
	| { readonly kind: 'created'; readonly bridge: Bridge }
	| { readonly kind: 'exists'; readonly bridge: Bridge }
	| { readonly kind: 'invalid'; readonly issues: readonly ChangeIssue[] }
	| { readonly kind: 'not found' }
	| {
			readonly kind: 'failed';
			readonly step: string;
			readonly reason: string;
			readonly bridge: Bridge | null;
	  };

// How a creation ended for the Twake dashboard, whose call may be answered while the creation goes
// on, with the bridge as it stands then.
export type DashboardCreation =
	| ConsoleCreation<ConsoleBridgeWithTenants>
	| { readonly kind: 'going on'; readonly bridge: ConsoleBridgeWithTenants };

// A creation that the checks before the platform's own steps refused, which made nothing.
type RefusedCreation = Extract<
	ConsoleCreation<never>,
	{ readonly kind: 'invalid' | 'not found' | 'failed' }
>;

// A creation that passed those checks: the change to make, as the person who asked for it.
type CheckedCreation =
	| { readonly kind: 'checked'; readonly author: TraceAuthor; readonly creation: CreationRequest }
	| RefusedCreation;

export interface ConsoleChangesDeps {
	readonly bridges: BridgeRunnerDeps;
	readonly controlPlane: ControlPlaneApi;
}

// The steps a creation stops at before the platform's own, which made nothing yet.
const HOMESERVER_STEP = 'homeserver';
const CONTROL_PLANE_STEP = 'control plane';

// A creation takes the three values a platform admin corrects and, if they choose one, the bridge's
// language, and nothing else, so that a mistyped `tenants` does not make a bridge that waits. What a
// creation that names no language leaves is `BridgeRequest`'s to say (../bridges/store.ts).
const creationValuesSchema = z.strictObject({
	serverName,
	homeserverUrl: httpUrl,
	twakeChatUrl: httpUrl,
	language: bridgeLanguage.optional()
});

// What the Twake dashboard's creation says of how it ends after the answer, for the log.
const CREATION_LOG_WORDS: EndLogWords<CreationResult> = {
	made: 'bridge creation made',
	notReady: 'bridge creation saved, bridge not ready',
	failed: 'bridge creation failed after the answer',
	notReported: 'bridge creation end not reported',
	madeKind: 'created'
};

export function makeConsoleChanges(deps: ConsoleChangesDeps): ConsoleChanges {
	const { bridges, controlPlane } = deps;
	const describeBridge = async (bridge: BridgeRow): Promise<ConsoleBridge> =>
		toConsoleBridge(await summarizeBridge(bridges.processes, bridge));
	const describeBridgeWithTenants = async (bridge: BridgeRow): Promise<ConsoleBridgeWithTenants> =>
		toConsoleBridgeWithTenants(
			await summarizeBridgeWithTenants(bridges.database, bridges.processes, bridge)
		);
	// Whether the control plane deploys the organization, or null when it does not say.
	const isDeployed = async (organization: string): Promise<boolean | null> => {
		const deployments = await readDeployments(controlPlane, bridges.logger);
		return deployments === null
			? null
			: deployments.some((deployment) => deployment.organization === organization);
	};
	// What a creation checks before the platform's own steps, for the console and the Twake dashboard
	// alike: the values, that the control plane deploys the organization and that its homeserver
	// answers. A creation refused here is the change's record, as the platform's own results are.
	const checkCreation = async (
		request: FastifyRequest,
		organization: string,
		values: unknown
	): Promise<CheckedCreation> => {
		const author = makeAuthor(request);
		const id = organizationId.safeParse(organization);
		const checked = creationValuesSchema.safeParse(values);
		if (!id.success || !checked.success) {
			await recordInvalidCreation(bridges, author, id.success ? id.data : null);
			const issues = [
				...(id.success ? [] : id.error.issues),
				...(checked.success ? [] : checked.error.issues)
			];
			return { kind: 'invalid', issues: issues.map(toChangeIssue) };
		}
		const refuse = async (
			outcome: 'not found' | 'failed',
			failure: { readonly step: string; readonly reason: string } | null
		): Promise<void> =>
			recordChange(bridges, author, {
				action: 'bridge.create',
				organizationId: id.data,
				targets: [],
				outcome,
				...failure
			});
		const deployed = await isDeployed(id.data);
		if (deployed === null) {
			const failure = { step: CONTROL_PLANE_STEP, reason: 'The control plane did not answer' };
			await refuse('failed', failure);
			return { kind: 'failed', ...failure, bridge: null };
		}
		if (!deployed) {
			await refuse('not found', null);
			return { kind: 'not found' };
		}
		const homeserver = await checkHomeserver(checked.data.homeserverUrl);
		if (!homeserver.ok) {
			const failure = { step: HOMESERVER_STEP, reason: homeserver.reason };
			await refuse('failed', failure);
			return { kind: 'failed', ...failure, bridge: null };
		}
		// A creation that did not end is resumed with the tenants its bridge holds: the platform takes
		// the request it is given as the bridge's own.
		const unfinished = await findOrganizationBridge(bridges.database, id.data);
		return {
			kind: 'checked',
			author,
			creation: {
				organizationId: id.data,
				...checked.data,
				...(unfinished?.state === 'creating' ? { tenants: unfinished.tenants } : {})
			}
		};
	};

	return {
		...makeAgreementChanges(bridges),
		...makeAllowlistChanges(bridges),
		...makeTenantChanges(deps),
		createBridge: async (request, organization, values) => {
			const checked = await checkCreation(request, organization, values);
			if (checked.kind !== 'checked') return checked;
			const created = await createBridgeAs(bridges, checked.author, checked.creation);
			const bridge = await describeBridge(created.bridge);
			return created.kind === 'failed'
				? { kind: 'failed', step: created.step, reason: created.reason, bridge }
				: { kind: created.kind, bridge };
		},
		startBridgeCreation: async (request, organization, values) => {
			const checked = await checkCreation(request, organization, values);
			if (checked.kind !== 'checked') return checked;
			const { author, creation } = checked;
			const started = await runUntilSaved(
				bridges.logger,
				{ organization: creation.organizationId },
				(listener) => createBridgeAs(bridges, author, creation, listener),
				CREATION_LOG_WORDS
			);
			if (started.kind === 'saved') {
				return { kind: 'going on', bridge: await describeBridgeWithTenants(started.bridge) };
			}
			const { result } = started;
			const bridge = await describeBridgeWithTenants(result.bridge);
			return result.kind === 'failed'
				? { kind: 'failed', step: result.step, reason: result.reason, bridge }
				: { kind: result.kind, bridge };
		},
		startBridgeDeletion: async (request, organization) => {
			const author = makeAuthor(request);
			const found = await findOrganizationBridge(bridges.database, organization);
			const marked = found === null ? null : await startDeletionAs(bridges, author, found.id);
			if (marked === null || marked.kind === 'deleted' || marked.kind === 'not found') {
				await recordChange(bridges, author, {
					action: 'bridge.delete',
					organizationId: organization,
					targets: [],
					outcome: 'not found'
				});
				return { kind: 'not found' };
			}
			return { kind: 'going on', bridge: await describeBridgeWithTenants(marked.bridge) };
		}
	};
}
