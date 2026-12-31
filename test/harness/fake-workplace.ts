import { setTimeout as sleep } from 'node:timers/promises';
import { fastify, type FastifyReply, type FastifyRequest } from 'fastify';
import { parse, stringify } from 'yaml';

import { makeToken } from './bridge-process.js';
import { LISTEN_HOST_FOR_CONTAINERS, type OrganizationSynapse } from './synapse.js';

// Twake Workplace's chat control plane, which registers bridges (docs/deploy.md), as its source at
// 6574d8372 does it, read 2026-12-23: a change answers 202 at once, and the organization's Synapse
// starts again with the registrations afterwards. The status goes from the deployment before the
// update to updating, verifying and succeeded; until it succeeded, a change answers 409.
export interface FakeWorkplace {
	readonly controlPlaneUrl: string;
	readonly token: string;
	readonly updates: readonly ForcedUpdate[];
	// The control plane's Secrets: the bridges' registrations and the organizations' values.
	listSecretNames(): readonly string[];
	readSecret(name: string): Readonly<Record<string, string>> | null;
	writeSecret(name: string, data: Readonly<Record<string, string>>): void;
	// The next change is made, but its forced update answers 503, as a control plane whose bus is
	// down, and renders nothing.
	refuseNextUpdate(): void;
	// The check of the next forced update fails after its render: the fake renders the
	// organization's Synapse again with the registrations of its last update that passed, and its
	// status says failed, as the control plane's rollback does.
	failNextCheck(): void;
	// The next change answers 409, as another operation began just before it, which ends soon after.
	answerNextUpdateBusy(): void;
	answerNextDeletionBusy(): void;
	// The control plane takes the next forced update and holds it: its status says updating until the
	// hold is released, as it does for the minutes that it deploys and checks an organization's
	// releases. A test that holds an update releases it, or the fake cannot close.
	holdNextUpdate(): HeldUpdate;
	// The control plane receives the next registration of a bridge and does not answer it until the
	// hold is released, as a request that its network or its queue delays. A test that holds one
	// releases it, or the platform's call waits for its timeout.
	holdNextRegistration(): HeldRegistration;
	// The organization's status says verifying, as while the control plane checks an operation
	// someone else began, until the returned function ends it with a deployment of its own: a change
	// meanwhile answers 409.
	holdAnotherOperation(organizationId: string): () => void;
	// The organization's last deployment failed, as after a check that did not pass, which the
	// deployment team has not mended yet: its status says failed until recoverDeployment.
	failDeployment(organizationId: string): void;
	// The organization's deployment succeeded again, as after the deployment team's fix, with the
	// registrations of its last update that passed.
	recoverDeployment(organizationId: string): void;
	// Every call the platform made to the control plane, in order, with its method and its path
	// below the control plane's address: what a test reads to tell that a bridge was never asked for.
	readonly requests: readonly { readonly method: string; readonly path: string }[];
	// The changes that answered 409 to another operation, and the status reads while one ran.
	readonly busyAnswers: number;
	readonly busyStatusReads: number;
	close(): Promise<void>;
}

export interface HeldUpdate {
	// Settles once the control plane took the update and shows it as updating.
	readonly taken: Promise<void>;
	// The control plane goes on with the update and ends it, as when its check passes.
	release(): void;
}

export interface HeldRegistration {
	// Settles once the control plane received the request, which it has not answered.
	readonly received: Promise<void>;
	// The control plane answers the request as it would have, had it not been held.
	release(): void;
}

interface FakeDeploymentStatus {
	readonly status: FakeDeploymentState;
	readonly currentStep: string;
	readonly deployedAt: string;
}

// Where an organization's Twake Chat deployment stands, as the control plane's status and list say it.
export type FakeDeploymentState = 'succeeded' | 'updating' | 'verifying' | 'failed';

// The control plane takes a forced update from a queue a moment after it answered 202: until
// then, its status still shows the deployment before the update.
const PICKUP_MS = 300;

// Where the control plane serves its deployments, which `controlPlaneUrl` ends with.
const API_PREFIX = '/api/v1/deployments';

function makeStatus(
	status: FakeDeploymentStatus['status'],
	deployedAt: string
): FakeDeploymentStatus {
	const steps = {
		succeeded: 'record-new-version',
		updating: 'deploy-twake-chat',
		verifying: 'verify-upgrade',
		failed: 'verify-upgrade'
	} as const;
	return { status, currentStep: steps[status], deployedAt };
}

export interface ForcedUpdate {
	readonly organizationId: string;
	readonly bridgeId: string;
	readonly change: 'register' | 'unregister';
	readonly actor: string;
}

export interface FakeOrganization {
	readonly chartVersion: string;
	// The Synapse a forced update starts again with the registrations the organization's values name.
	// An organization without one, as the console's list needs, takes the update and renders nothing.
	readonly synapse?: OrganizationSynapse;
	// The domain the control plane deploys it for, which its list gives: the id's own by default.
	readonly domain?: string;
	// Where its deployment stands until an update takes it: succeeded by default.
	readonly status?: FakeDeploymentState;
	// Whether the control plane holds its organization suspended, which its list says.
	readonly suspended?: boolean;
}

export interface FakeWorkplaceOptions {
	// The address it listens on: every address on Linux by default, where a container reaches it.
	readonly listenHost?: string;
}

interface AppServiceEntry {
	readonly name?: unknown;
	readonly secretName?: unknown;
}

interface OrganizationValues {
	readonly synapse?: { readonly extraAppServices?: readonly AppServiceEntry[] };
}

interface BridgeRoute {
	readonly Params: { readonly organizationId: string; readonly bridgeId: string };
}

interface RegistrationRoute extends BridgeRoute {
	readonly Body: { readonly registration?: unknown; readonly doublePuppetRegistration?: unknown };
}

function makeEntries(bridgeId: string): readonly { name: string; secretName: string }[] {
	return [
		{ name: 'twakeTeamsConnect', secretName: `twake-teams-connect-${bridgeId}` },
		{
			name: 'twakeTeamsConnectDoublePuppet',
			secretName: `twake-teams-connect-${bridgeId}-double-puppet`
		}
	];
}

export async function startFakeWorkplace(
	organizations: ReadonlyMap<string, FakeOrganization>,
	options: FakeWorkplaceOptions = {}
): Promise<FakeWorkplace> {
	const token = makeToken();
	const secrets = new Map<string, Readonly<Record<string, string>>>();
	const updates: ForcedUpdate[] = [];
	const requests: { method: string; path: string }[] = [];
	const renders = new Map<string, Promise<void>>();
	const statuses = new Map<string, FakeDeploymentStatus>();
	// The registrations each organization's last update that passed its check rendered.
	const passedRegistrations = new Map<string, ReadonlyMap<string, string>>();
	let refusesUpdate = false;
	let heldNextUpdate: {
		readonly markTaken: () => void;
		readonly released: Promise<void>;
	} | null = null;
	let heldNextRegistration: {
		readonly markReceived: () => void;
		readonly released: Promise<void>;
	} | null = null;
	const updateControls = {
		failsNextCheck: false,
		busyNextUpdate: false,
		busyNextDeletion: false,
		busyAnswers: 0,
		busyStatusReads: 0
	};
	const startedAt = new Date().toISOString();
	const readStatus = (organizationId: string): FakeDeploymentStatus =>
		statuses.get(organizationId) ??
		makeStatus(organizations.get(organizationId)?.status ?? 'succeeded', startedAt);

	const readValues = (organizationId: string): OrganizationValues =>
		(parse(secrets.get(`twake-chat-values-${organizationId}`)?.['values.yaml'] ?? '', {
			version: '1.1'
		}) as OrganizationValues | null) ?? {};
	const listEntries = (organizationId: string): readonly AppServiceEntry[] =>
		readValues(organizationId).synapse?.extraAppServices ?? [];
	const writeEntries = (organizationId: string, entries: readonly AppServiceEntry[]): void => {
		const values = readValues(organizationId);
		const changed = { ...values, synapse: { ...values.synapse, extraAppServices: entries } };
		secrets.set(`twake-chat-values-${organizationId}`, {
			'values.yaml': stringify(changed, { version: '1.1' })
		});
	};
	const isNamed = (organizationId: string, bridgeId: string): boolean =>
		listEntries(organizationId).some(({ secretName }) =>
			makeEntries(bridgeId).some((entry) => entry.secretName === secretName)
		);

	// The registrations an organization's values name, in their order, from the Secrets they name,
	// which it loads.
	const render = async (
		organizationId: string,
		synapse: OrganizationSynapse | undefined
	): Promise<ReadonlyMap<string, string>> => {
		const registrations = new Map<string, string>();
		for (const { name, secretName } of listEntries(organizationId)) {
			if (typeof name !== 'string' || typeof secretName !== 'string') continue;
			const registration = secrets.get(secretName)?.['registration.yaml'];
			if (registration !== undefined) registrations.set(name, registration);
		}
		await synapse?.loadRegistrations(registrations);
		return registrations;
	};

	const app = fastify({ logger: false });
	app.addHook('onRequest', async (request) => {
		requests.push({ method: request.method, path: request.url.slice(API_PREFIX.length) });
	});
	app.addHook('onRequest', async (request, reply) => {
		if (request.headers.authorization !== `Bearer ${token}`) {
			await reply.code(401).send({ error: 'Unauthorized' });
		}
	});

	// The list of the control plane's deployments, deleted ones left out, as listDeploymentSummaries
	// gives it (twake-chat-control-plane, services/deployments/index.ts, read 2026-12-20): the
	// deployment's own fields and its controls', whose row a tenant without any reads as the
	// defaults. The platform reads some of them, and the fake gives them all.
	app.get('/api/v1/deployments/deployments', async (_request, reply) =>
		reply.send(
			[...organizations].map(([organizationId, organization]) => {
				const status = readStatus(organizationId);
				return {
					organization: organizationId,
					domain: organization.domain ?? `${organizationId}.example.test`,
					status: status.status,
					currentStep: status.currentStep,
					chartVersion: organization.chartVersion,
					autoLoginChartVersion: null,
					federationEnabled: false,
					createdAt: startedAt,
					updatedAt: status.deployedAt,
					suspended: organization.suspended ?? false,
					suspendedReason: null,
					suspendedAt: null,
					dnsBlockedAt: null,
					dnsBlockReasons: null,
					assistantsEnabled: false,
					assistantsSkippedAt: null,
					assistantsSkipReasons: null
				};
			})
		)
	);

	const readActor = (request: FastifyRequest): string | null => {
		const actor = request.headers['x-actor'];
		return typeof actor === 'string' && actor !== '' ? decodeURIComponent(actor) : null;
	};
	// Someone else's operation, which ends soon after.
	const beginOperation = (organizationId: string): void => {
		statuses.set(organizationId, makeStatus('verifying', readStatus(organizationId).deployedAt));
		const endOperation = async (): Promise<void> => {
			await sleep(PICKUP_MS);
			statuses.set(organizationId, makeStatus('succeeded', new Date().toISOString()));
		};
		renders.set(organizationId, endOperation());
	};
	// Why the control plane takes no change of the organization's bridge now, null when it does.
	const findRefusal = (organizationId: string): string | null => {
		if (updateControls.busyNextUpdate) {
			updateControls.busyNextUpdate = false;
			beginOperation(organizationId);
		} else if (readStatus(organizationId).status === 'succeeded') {
			return organizations.get(organizationId)?.suspended === true
				? `${organizationId} is suspended, unsuspend it before changing its Teams bridge`
				: null;
		}
		updateControls.busyAnswers += 1;
		return `Deployment for ${organizationId} must be in succeeded state to change its Teams bridge (current: ${readStatus(organizationId).status})`;
	};
	// The answer of a change whose Secrets and values are written: its forced update, or its refusal.
	const enqueueUpdate = (update: ForcedUpdate, reply: FastifyReply): FastifyReply => {
		const { organizationId, bridgeId } = update;
		if (refusesUpdate) {
			refusesUpdate = false;
			return reply.code(503).send({ error: 'Unavailable' });
		}
		updates.push(update);
		const synapse = organizations.get(organizationId)?.synapse;
		const fails = updateControls.failsNextCheck;
		updateControls.failsNextCheck = false;
		const hold = heldNextUpdate;
		heldNextUpdate = null;
		// The renders of an organization run one after the other, after the answer.
		const previous = renders.get(organizationId) ?? null;
		const renderAfter = async (): Promise<void> => {
			await previous;
			await sleep(PICKUP_MS);
			const deployedAt = new Date().toISOString();
			statuses.set(organizationId, makeStatus('updating', deployedAt));
			hold?.markTaken();
			await hold?.released;
			const rendered = await render(organizationId, synapse);
			statuses.set(organizationId, makeStatus('verifying', deployedAt));
			if (fails) {
				await synapse?.loadRegistrations(
					passedRegistrations.get(organizationId) ?? new Map<string, string>()
				);
				statuses.set(organizationId, makeStatus('failed', deployedAt));
				return;
			}
			passedRegistrations.set(organizationId, rendered);
			statuses.set(organizationId, makeStatus('succeeded', deployedAt));
		};
		renders.set(organizationId, renderAfter());
		return reply.code(202).send({ accepted: true, organizationId, bridgeId, updateEnqueued: true });
	};

	const bridgePath = '/api/v1/deployments/deployment/:organizationId/teams-bridges/:bridgeId';
	app.put<RegistrationRoute>(bridgePath, async (request, reply) => {
		const actor = readActor(request);
		const { organizationId, bridgeId } = request.params;
		const { registration, doublePuppetRegistration } = request.body;
		if (
			actor === null ||
			!/^[0-9a-f]{12}$/.test(bridgeId) ||
			typeof registration !== 'string' ||
			typeof doublePuppetRegistration !== 'string'
		) {
			return reply.code(400).send({ error: 'Invalid request' });
		}
		if (!organizations.has(organizationId)) {
			return reply.code(404).send({ error: 'Deployment not found' });
		}
		const hold = heldNextRegistration;
		heldNextRegistration = null;
		hold?.markReceived();
		await hold?.released;
		const refusal = findRefusal(organizationId);
		if (refusal !== null) return reply.code(409).send({ error: refusal });
		const entries = makeEntries(bridgeId);
		const current = listEntries(organizationId);
		const missing = entries.filter(({ name }) => !current.some((entry) => entry.name === name));
		if (
			entries.some(({ name, secretName }) =>
				current.some((entry) => entry.name === name && entry.secretName !== secretName)
			)
		) {
			return reply.code(409).send({ error: `${organizationId} already has another Teams bridge` });
		}
		const contents = [registration, doublePuppetRegistration];
		const isOther = entries.some(({ secretName }, index) => {
			const stored = secrets.get(secretName)?.['registration.yaml'];
			return stored !== undefined && stored !== contents[index];
		});
		if (isOther) {
			return reply.code(409).send({
				error: `Teams bridge ${bridgeId} has other registrations: unregister it and delete them first`
			});
		}
		entries.forEach(({ secretName }, index) => {
			secrets.set(secretName, { 'registration.yaml': contents[index] ?? '' });
		});
		writeEntries(organizationId, [...current, ...missing]);
		return enqueueUpdate({ organizationId, bridgeId, change: 'register', actor }, reply);
	});
	app.delete<BridgeRoute>(bridgePath, async (request, reply) => {
		const actor = readActor(request);
		if (actor === null) return reply.code(400).send({ error: 'No actor' });
		const { organizationId, bridgeId } = request.params;
		const named = isNamed(organizationId, bridgeId);
		const getsNoUpdate =
			!organizations.has(organizationId) || readStatus(organizationId).status === 'failed';
		const refusal = getsNoUpdate ? null : findRefusal(organizationId);
		if (refusal !== null) return reply.code(409).send({ error: refusal });
		const entries = makeEntries(bridgeId);
		if (named) {
			writeEntries(
				organizationId,
				listEntries(organizationId).filter(
					({ secretName }) => !entries.some((entry) => entry.secretName === secretName)
				)
			);
		}
		if (getsNoUpdate || (!named && !entries.some(({ secretName }) => secrets.has(secretName)))) {
			return reply.send({ accepted: true, organizationId, bridgeId, updateEnqueued: false });
		}
		return enqueueUpdate({ organizationId, bridgeId, change: 'unregister', actor }, reply);
	});
	app.delete<BridgeRoute>(`${bridgePath}/registrations`, async (request, reply) => {
		if (readActor(request) === null) return reply.code(400).send({ error: 'No actor' });
		const { organizationId, bridgeId } = request.params;
		const isDeployed = organizations.has(organizationId);
		if (updateControls.busyNextDeletion) {
			updateControls.busyNextDeletion = false;
			beginOperation(organizationId);
		}
		const { status } = readStatus(organizationId);
		if (isDeployed && status !== 'succeeded') {
			updateControls.busyAnswers += 1;
			return reply.code(409).send({
				error: `Deployment for ${organizationId} must be in succeeded state to delete a bridge's registrations (current: ${status})`
			});
		}
		if (isNamed(organizationId, bridgeId)) {
			return reply
				.code(409)
				.send({ error: `The registrations of Teams bridge ${bridgeId} are still in use` });
		}
		for (const { secretName } of makeEntries(bridgeId)) secrets.delete(secretName);
		return reply.send({ success: true, organizationId, bridgeId });
	});
	app.get<{ Params: { organizationId: string } }>(
		'/api/v1/deployments/deployment/:organizationId/status',
		async (request, reply) => {
			const { organizationId } = request.params;
			if (!organizations.has(organizationId)) {
				return reply.code(404).send({ error: 'Deployment not found' });
			}
			const status = readStatus(organizationId);
			if (status.status !== 'succeeded') updateControls.busyStatusReads += 1;
			return reply.send({ organizationId, chat: status });
		}
	);

	await app.listen({ host: options.listenHost ?? LISTEN_HOST_FOR_CONTAINERS, port: 0 });
	const address = app.server.address();
	if (address === null || typeof address === 'string') throw new Error('The fake has no port');
	return {
		controlPlaneUrl: `http://127.0.0.1:${address.port}${API_PREFIX}`,
		token,
		updates,
		requests,
		listSecretNames: () => [...secrets.keys()].sort(),
		readSecret: (name) => secrets.get(name) ?? null,
		writeSecret: (name, data) => {
			secrets.set(name, { ...data });
		},
		failNextCheck: () => {
			updateControls.failsNextCheck = true;
		},
		answerNextUpdateBusy: () => {
			updateControls.busyNextUpdate = true;
		},
		answerNextDeletionBusy: () => {
			updateControls.busyNextDeletion = true;
		},
		holdNextUpdate: () => {
			const taken = Promise.withResolvers<void>();
			const released = Promise.withResolvers<void>();
			heldNextUpdate = { markTaken: taken.resolve, released: released.promise };
			return { taken: taken.promise, release: released.resolve };
		},
		holdNextRegistration: () => {
			const received = Promise.withResolvers<void>();
			const released = Promise.withResolvers<void>();
			heldNextRegistration = { markReceived: received.resolve, released: released.promise };
			return { received: received.promise, release: released.resolve };
		},
		holdAnotherOperation: (organizationId) => {
			statuses.set(organizationId, makeStatus('verifying', readStatus(organizationId).deployedAt));
			return () => {
				statuses.set(organizationId, makeStatus('succeeded', new Date().toISOString()));
			};
		},
		failDeployment: (organizationId) => {
			statuses.set(organizationId, makeStatus('failed', readStatus(organizationId).deployedAt));
		},
		recoverDeployment: (organizationId) => {
			statuses.set(organizationId, makeStatus('succeeded', readStatus(organizationId).deployedAt));
		},
		get busyAnswers() {
			return updateControls.busyAnswers;
		},
		get busyStatusReads() {
			return updateControls.busyStatusReads;
		},
		refuseNextUpdate: () => {
			refusesUpdate = true;
		},
		close: async () => {
			await Promise.allSettled([...renders.values()]);
			await app.close();
		}
	};
}
