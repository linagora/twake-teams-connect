import { randomUUID } from 'node:crypto';
import { fastify } from 'fastify';
import { z } from 'zod';

import { signAgreement } from '../harness/agreements.js';
import type { FakeLdapRest } from '../harness/fake-ldap-rest.js';
import type { FakeSso } from '../harness/fake-sso.js';
import type { FakeDeploymentState, FakeOrganization } from '../harness/fake-workplace.js';
import type { RunningPlatform } from '../harness/platform.js';

// What the journeys ask of the stack beyond the console itself: the organizations the fake control
// plane deploys, the bridges the platform keeps for them, the organization admin whom the directory
// lists as an organization's owner and the SSO's page offers, and the changes the command line
// made. A journey makes the organizations it needs, each under an id of its own, so that journeys
// that run at once never meet in one row. The control server listens on the machine itself, as
// every fake of the stack does, and takes no credential, since it holds none of the platform's.
const DEPLOYMENT_STATES = [
	'succeeded',
	'updating',
	'verifying',
	'failed'
] as const satisfies readonly FakeDeploymentState[];

const organizationSchema = z.strictObject({
	id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/),
	domain: z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/),
	status: z.enum(DEPLOYMENT_STATES).default('succeeded'),
	suspended: z.boolean().default(false),
	// The bridge the platform already has for it: one that waits for its home tenant, one whose
	// creation stopped at its registration, or one that got its home tenant and did not start, as the
	// control plane holds its deployment failed.
	bridge: z.enum(['waiting', 'failed registration', 'failed start']).nullable().default(null),
	// Whether that bridge has the organization's agreement, without which it connects no tenant.
	agreement: z.boolean().default(true),
	// The person who administers it in Twake Workplace's directory, and whom the SSO's page offers to
	// sign in as, with the name the directory gives the organization.
	admin: z
		.strictObject({
			name: z.string().min(1),
			email: z.email(),
			organizationName: z.string().min(1)
		})
		.nullable()
		.default(null)
});

// What the platform's admin API answers to a creation, of which the seed reads the bridge's id.
const createdBridgeSchema = z.object({ id: z.string() });

// Changes the command line made to an organization, for the trace to show. Each is a creation the
// admin API refuses, which is the cheapest change to make and the trace records all the same.
const changesSchema = z.strictObject({
	organization: organizationSchema.shape.id,
	count: z.number().int().min(1).max(100)
});

export interface ControlDeps {
	// The fake control plane's organizations, which it reads at each request.
	readonly organizations: Map<string, FakeOrganization>;
	readonly platform: RunningPlatform;
	// What an organization admin signs in with, and the directory that names them.
	readonly sso: FakeSso;
	readonly directory: FakeLdapRest;
	// A homeserver that answers, which the bridges seeded here point at.
	readonly homeserverUrl: string;
	readonly chartVersion: string;
	readonly listenHost: string;
}

export interface Control {
	readonly url: string;
	close(): Promise<void>;
}

export async function startControl(deps: ControlDeps): Promise<Control> {
	const app = fastify({ logger: false });
	app.post('/organizations', async (request, reply) => {
		const parsed = organizationSchema.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'invalid' });
		const { id, domain, status, suspended, bridge, agreement, admin } = parsed.data;
		if (deps.organizations.has(id)) return reply.code(409).send({ error: 'exists' });
		if (bridge?.startsWith('failed') === true && status !== 'failed') {
			return reply
				.code(400)
				.send({ error: 'A registration fails only in a deployment that failed' });
		}
		deps.organizations.set(id, { chartVersion: deps.chartVersion, domain, status, suspended });
		if (admin !== null) {
			deps.sso.addPerson({ email: admin.email, name: admin.name });
			deps.directory.addOrganization({
				id,
				name: admin.organizationName,
				domain,
				users: [{ uid: 'owner', displayName: admin.name, mail: admin.email, role: 'owner' }]
			});
		}
		if (bridge !== null) {
			const created = await deps.platform.callApi('POST', '/bridges', {
				organizationId: id,
				serverName: domain,
				homeserverUrl: `${deps.homeserverUrl}/${id}`,
				twakeChatUrl: `https://chat-${id}.example.org`,
				...(bridge === 'failed registration'
					? {
							tenants: {
								home: {
									id: randomUUID(),
									name: 'Seeded tenant',
									emailDomains: [domain]
								},
								partners: []
							}
						}
					: {})
			});
			// A creation that stops at its registration answers 502, which is what the seed asks for.
			if (created.status !== (bridge === 'failed registration' ? 502 : 201)) {
				return reply.code(502).send({ error: 'The platform did not make the bridge' });
			}
			if (bridge === 'failed registration') return reply.code(201).send({ id });
			const { id: bridgeId } = createdBridgeSchema.parse(created.body);
			if (agreement) await signAgreement(deps.platform, bridgeId);
			if (bridge === 'failed start') {
				// The home tenant is saved, and the registration that its start asks of the control plane
				// fails: the bridge keeps waiting, with that step failed.
				const tenanted = await deps.platform.callApi('PUT', `/bridges/${bridgeId}/tenants`, {
					home: { id: randomUUID(), name: 'Seeded tenant', emailDomains: [domain] },
					partners: []
				});
				if (tenanted.status !== 502) {
					return reply.code(502).send({ error: 'The platform did not leave the start failed' });
				}
			}
		}
		return reply.code(201).send({ id });
	});
	app.post('/changes', async (request, reply) => {
		const parsed = changesSchema.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'invalid' });
		const { organization, count } = parsed.data;
		for (let made = 0; made < count; made++) {
			const refused = await deps.platform.callApi('POST', '/bridges', {
				organizationId: organization
			});
			if (refused.status !== 400) {
				return reply.code(502).send({ error: 'The platform did not refuse the creation' });
			}
		}
		return reply.code(201).send({ count });
	});
	await app.listen({ host: deps.listenHost, port: 0 });
	const address = app.server.address();
	if (address === null || typeof address === 'string') throw new Error('The control has no port');
	return { url: `http://127.0.0.1:${address.port}`, close: () => app.close() };
}
