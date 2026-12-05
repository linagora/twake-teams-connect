import { fastify, type FastifyInstance, type FastifyReply } from 'fastify';
import { z } from 'zod';

import { escapeHtml } from '../../infra/html.js';
import type { SimulatedMicrosoft } from './microsoft.js';

const newUser = z.object({ email: z.email(), type: z.enum(['Member', 'Guest']) });
const health = z.object({ healthy: z.boolean() });

// The simulator's HTTP side, on a port of its own: the sign-in pages browsers reach, and the
// control surface tests and developers drive. It serves only the simulator.
export function makeSimulatorServer(microsoft: SimulatedMicrosoft): FastifyInstance {
	const app = fastify({ logger: false });

	app.get<{ Params: { tenantId: string } }>(
		'/:tenantId/oauth2/v2.0/authorize',
		async (request, reply) => {
			const { tenantId } = request.params;
			const query = readQuery(request.url);
			const problem = microsoft.findRequestProblem(tenantId, query);
			const tenant = microsoft.findTenant(tenantId);
			if (problem !== null || tenant === null) {
				return sendHtml(reply, 400, `<p>${escapeHtml(problem ?? 'unknown tenant')}</p>`);
			}
			const hidden = [...query]
				.filter(([name]) => name !== 'login_hint')
				.map(([name, value]) => makeInputHtml('hidden', name, value));
			return sendHtml(
				reply,
				200,
				[
					`<h1>Sign in to ${escapeHtml(tenant.name)}</h1>`,
					'<form method="get" action="login">',
					makeInputHtml('email', 'login', query.get('login_hint') ?? ''),
					...hidden,
					'<button type="submit">Sign in</button>',
					'</form>'
				].join('\n')
			);
		}
	);

	app.get<{ Params: { tenantId: string } }>(
		'/:tenantId/oauth2/v2.0/login',
		async (request, reply) => {
			const query = readQuery(request.url);
			const outcome = microsoft.signIn(request.params.tenantId, query, query.get('login') ?? '');
			if (!outcome.ok) return sendHtml(reply, 400, `<p>${escapeHtml(outcome.problem)}</p>`);
			return reply.redirect(outcome.redirectTo, 302);
		}
	);

	app.post<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/users',
		async (request, reply) => {
			const parsed = newUser.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an email and a type' });
			const user = microsoft.addUser(request.params.tenantId, parsed.data);
			if (user === null) return reply.code(404).send({ error: 'Unknown tenant' });
			return reply.code(201).send({ id: user.id });
		}
	);

	app.put('/_control/health', async (request, reply) => {
		const parsed = health.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected healthy' });
		microsoft.setHealthy(parsed.data.healthy);
		return reply.code(204).send();
	});

	app.get('/_control/tokens', async () => ({ tokens: microsoft.listIssuedTokens() }));

	return app;
}

function readQuery(url: string): URLSearchParams {
	return new URL(url, 'http://simulator').searchParams;
}

function makeInputHtml(type: string, name: string, value: string): string {
	return `<input type="${type}" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;
}

async function sendHtml(reply: FastifyReply, status: number, body: string): Promise<FastifyReply> {
	return reply
		.code(status)
		.type('text/html; charset=utf-8')
		.send(`<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n${body}\n</html>\n`);
}
