import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fastify } from 'fastify';
import { parse } from 'yaml';

import { makeToken } from './bridge-process.js';
import { LISTEN_HOST_FOR_CONTAINERS, type OrganizationSynapse } from './synapse.js';

// What the platform registers bridges through, as Twake Workplace runs it: Kubernetes' Secrets of
// the organizations' namespace, and the chat control plane, whose forced update renders an
// organization's Synapse with the application services its values name (docs/deploy.md). The
// fake answers the update at once, as the control plane does with 202, and starts the
// organization's Synapse again with those registrations afterwards. Its status shows the
// deployment before the update until it takes the update, then updating with the update's
// deployment time, verifying once Synapse answers, and succeeded; while it is not succeeded, a
// forced update answers 409, as the control plane does (5.3.24's source, read 2026-12-19).
export interface FakeWorkplace {
	readonly kubernetesUrl: string;
	readonly tokenFile: string;
	readonly controlPlaneUrl: string;
	// The platform's ServiceAccount's token and the control plane's operations token.
	readonly serviceAccountToken: string;
	readonly opsToken: string;
	readonly namespace: string;
	readonly updates: readonly ForcedUpdate[];
	listSecretNames(): readonly string[];
	readSecret(name: string): Readonly<Record<string, string>> | null;
	writeSecret(name: string, data: Readonly<Record<string, string>>): void;
	// The next forced update answers 503, as a control plane that cannot render then would, and
	// renders nothing.
	refuseNextUpdate(): void;
	// The check of the next forced update fails after its render: the fake renders the
	// organization's Synapse again with the registrations of its last update that passed, and its
	// status says failed, as the control plane's rollback does.
	failNextCheck(): void;
	// The next forced update answers 409, as when another operation began just before it.
	answerNextUpdateBusy(): void;
	// The control plane takes the next forced update and holds it: its status says updating until the
	// hold is released, as it does for the minutes that it deploys and checks an organization's
	// releases. A test that holds an update releases it, or the fake cannot close.
	holdNextUpdate(): HeldUpdate;
	// The organization's status says verifying, as while the control plane checks an operation
	// someone else began, until the returned function ends it with a deployment of its own: a forced
	// update meanwhile answers 409.
	holdAnotherOperation(organizationId: string): () => void;
	// The organization's deployment succeeded again, as after the deployment team's fix, with the
	// registrations of its last update that passed.
	recoverDeployment(organizationId: string): void;
	// The forced updates that answered 409, and the status reads while another operation ran.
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
	readonly app: unknown;
	readonly version: unknown;
	readonly force: unknown;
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

interface StoredSecret {
	readonly labels: Readonly<Record<string, string>>;
	readonly data: Readonly<Record<string, string>>;
	readonly resourceVersion: string;
}

const NAMESPACE = 'saas-a';

export interface FakeWorkplaceOptions {
	// The address it listens on: every address on Linux by default, where a container reaches it.
	readonly listenHost?: string;
}

export async function startFakeWorkplace(
	organizations: ReadonlyMap<string, FakeOrganization>,
	options: FakeWorkplaceOptions = {}
): Promise<FakeWorkplace> {
	const serviceAccountToken = makeToken();
	const opsToken = makeToken();
	const tokenDir = await mkdtemp(join(tmpdir(), 'teams-connect-service-account-'));
	const tokenFile = join(tokenDir, 'token');
	await writeFile(tokenFile, `${serviceAccountToken}\n`);
	const secrets = new Map<string, StoredSecret>();
	const updates: ForcedUpdate[] = [];
	const renders = new Map<string, Promise<void>>();
	const statuses = new Map<string, FakeDeploymentStatus>();
	// The registrations each organization's last update that passed its check rendered.
	const passedRegistrations = new Map<string, ReadonlyMap<string, string>>();
	let refusesUpdate = false;
	let heldNextUpdate: {
		readonly markTaken: () => void;
		readonly released: Promise<void>;
	} | null = null;
	const updateControls = {
		failsNextCheck: false,
		busyNextUpdate: false,
		busyAnswers: 0,
		busyStatusReads: 0
	};
	let version = 0;
	const startedAt = new Date().toISOString();
	const readStatus = (organizationId: string): FakeDeploymentStatus =>
		statuses.get(organizationId) ??
		makeStatus(organizations.get(organizationId)?.status ?? 'succeeded', startedAt);
	const store = (
		name: string,
		labels: Record<string, string>,
		data: Record<string, string>
	): StoredSecret => {
		version += 1;
		const stored = { labels, data, resourceVersion: String(version) };
		secrets.set(name, stored);
		return stored;
	};
	const toObject = (name: string, secret: StoredSecret): object => ({
		apiVersion: 'v1',
		kind: 'Secret',
		type: 'Opaque',
		metadata: {
			name,
			namespace: NAMESPACE,
			labels: secret.labels,
			resourceVersion: secret.resourceVersion
		},
		data: encode(secret.data)
	});

	// The registrations an organization's values name, in their order, from the Secrets they name,
	// which it loads.
	const render = async (
		organizationId: string,
		synapse: OrganizationSynapse | undefined
	): Promise<ReadonlyMap<string, string>> => {
		const values = secrets.get(`twake-chat-values-${organizationId}`)?.data['values.yaml'] ?? '';
		const parsed = parse(values, { version: '1.1' }) as {
			synapse?: { extraAppServices?: unknown };
		} | null;
		const entries = Array.isArray(parsed?.synapse?.extraAppServices)
			? parsed.synapse.extraAppServices
			: [];
		const registrations = new Map<string, string>();
		for (const entry of entries as { name?: unknown; secretName?: unknown }[]) {
			if (typeof entry.name !== 'string' || typeof entry.secretName !== 'string') continue;
			const registration = secrets.get(entry.secretName)?.data['registration.yaml'];
			if (registration !== undefined) registrations.set(entry.name, registration);
		}
		await synapse?.loadRegistrations(registrations);
		return registrations;
	};

	const app = fastify({ logger: false });
	app.addHook('onRequest', async (request, reply) => {
		const expected = request.url.startsWith('/api/v1/deployments') ? opsToken : serviceAccountToken;
		if (request.headers.authorization !== `Bearer ${expected}`) {
			await reply.code(401).send({ kind: 'Status', code: 401 });
		}
	});

	const secretPath = '/api/v1/namespaces/:namespace/secrets';
	app.get<{ Params: { namespace: string; name: string } }>(
		`${secretPath}/:name`,
		async (request, reply) => {
			const secret =
				request.params.namespace === NAMESPACE ? secrets.get(request.params.name) : undefined;
			if (secret === undefined) return reply.code(404).send({ kind: 'Status', code: 404 });
			return reply.send(toObject(request.params.name, secret));
		}
	);
	app.post<{ Params: { namespace: string }; Body: SecretBody }>(
		secretPath,
		async (request, reply) => {
			const name = request.body.metadata?.name ?? '';
			if (request.params.namespace !== NAMESPACE || name === '')
				return reply.code(400).send({ kind: 'Status', code: 400 });
			if (secrets.has(name)) return reply.code(409).send({ kind: 'Status', code: 409 });
			const stored = store(name, request.body.metadata?.labels ?? {}, readData(request.body));
			return reply.code(201).send(toObject(name, stored));
		}
	);
	app.put<{ Params: { namespace: string; name: string }; Body: SecretBody }>(
		`${secretPath}/:name`,
		async (request, reply) => {
			const { name } = request.params;
			const current = secrets.get(name);
			if (request.params.namespace !== NAMESPACE || current === undefined) {
				return reply.code(404).send({ kind: 'Status', code: 404 });
			}
			if (request.body.metadata?.resourceVersion !== current.resourceVersion) {
				return reply.code(409).send({ kind: 'Status', code: 409 });
			}
			const stored = store(name, request.body.metadata?.labels ?? {}, readData(request.body));
			return reply.send(toObject(name, stored));
		}
	);
	app.delete<{ Params: { namespace: string; name: string } }>(
		`${secretPath}/:name`,
		async (request, reply) => {
			if (request.params.namespace !== NAMESPACE || !secrets.delete(request.params.name)) {
				return reply.code(404).send({ kind: 'Status', code: 404 });
			}
			return reply.send({ kind: 'Status', code: 200 });
		}
	);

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
	app.post<{ Params: { organizationId: string }; Body: Record<string, unknown> }>(
		'/api/v1/deployments/deployment/:organizationId/update',
		async (request, reply) => {
			const actor = request.headers['x-actor'];
			if (typeof actor !== 'string' || actor === '')
				return reply.code(400).send({ error: 'No actor' });
			const { organizationId } = request.params;
			const organization = organizations.get(organizationId);
			if (organization === undefined)
				return reply.code(404).send({ error: 'Deployment not found' });
			if (refusesUpdate) {
				refusesUpdate = false;
				return reply.code(503).send({ error: 'Unavailable' });
			}
			const current = readStatus(organizationId);
			if (current.status !== 'succeeded' || updateControls.busyNextUpdate) {
				updateControls.busyNextUpdate = false;
				updateControls.busyAnswers += 1;
				return reply.code(409).send({
					error: `Deployment for ${organizationId} must be in succeeded state to update its chart (current: ${current.status})`
				});
			}
			updates.push({
				organizationId,
				app: request.body.app,
				version: request.body.version,
				force: request.body.force,
				actor: decodeURIComponent(actor)
			});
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
				const rendered = await render(organizationId, organization.synapse);
				statuses.set(organizationId, makeStatus('verifying', deployedAt));
				if (fails) {
					await organization.synapse?.loadRegistrations(
						passedRegistrations.get(organizationId) ?? new Map<string, string>()
					);
					statuses.set(organizationId, makeStatus('failed', deployedAt));
					return;
				}
				passedRegistrations.set(organizationId, rendered);
				statuses.set(organizationId, makeStatus('succeeded', deployedAt));
			};
			renders.set(organizationId, renderAfter());
			return reply.code(202).send({ success: true, organizationId });
		}
	);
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
	const url = `http://127.0.0.1:${address.port}`;
	return {
		kubernetesUrl: url,
		tokenFile,
		controlPlaneUrl: `${url}/api/v1/deployments`,
		serviceAccountToken,
		opsToken,
		namespace: NAMESPACE,
		updates,
		listSecretNames: () => [...secrets.keys()].sort(),
		readSecret: (name) => secrets.get(name)?.data ?? null,
		writeSecret: (name, data) => {
			store(name, {}, { ...data });
		},
		failNextCheck: () => {
			updateControls.failsNextCheck = true;
		},
		answerNextUpdateBusy: () => {
			updateControls.busyNextUpdate = true;
		},
		holdNextUpdate: () => {
			const taken = Promise.withResolvers<void>();
			const released = Promise.withResolvers<void>();
			heldNextUpdate = { markTaken: taken.resolve, released: released.promise };
			return { taken: taken.promise, release: released.resolve };
		},
		holdAnotherOperation: (organizationId) => {
			statuses.set(organizationId, makeStatus('verifying', readStatus(organizationId).deployedAt));
			return () => {
				statuses.set(organizationId, makeStatus('succeeded', new Date().toISOString()));
			};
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
			await rm(tokenDir, { recursive: true, force: true });
		}
	};
}

interface SecretBody {
	readonly metadata?: {
		readonly name?: string;
		readonly labels?: Record<string, string>;
		readonly resourceVersion?: string;
	};
	readonly data?: Record<string, string>;
	readonly stringData?: Record<string, string>;
}

function readData(body: SecretBody): Record<string, string> {
	const decoded = Object.fromEntries(
		Object.entries(body.data ?? {}).map(([key, value]) => [
			key,
			Buffer.from(value, 'base64').toString('utf8')
		])
	);
	return { ...decoded, ...body.stringData };
}

function encode(data: Readonly<Record<string, string>>): Record<string, string> {
	return Object.fromEntries(
		Object.entries(data).map(([key, value]) => [key, Buffer.from(value, 'utf8').toString('base64')])
	);
}
