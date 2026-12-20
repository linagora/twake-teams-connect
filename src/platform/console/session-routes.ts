import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { summarizeError } from '../../infra/errors.js';
import { getPerson, requireAccess, type ConsoleApiContext } from './context.js';

const logoutBodySchema = z.object({ logout_token: z.string().min(1) });

// The person's own session: who they are, and the end of it.
export function registerSessionRoutes(api: FastifyInstance, context: ConsoleApiContext): void {
	// Who the person is, what they may do, and the organizations they administer, which Twake
	// Workplace's directory tells: 503 while it does not answer, which is no verdict on the person.
	api.get('/me', { preHandler: context.requirePerson }, async (request, reply) => {
		const person = getPerson(request);
		const access = await requireAccess(context, request, reply);
		if (access === null) return reply;
		return reply.send({
			subject: person.subject,
			email: person.email,
			name: person.name,
			roles: access.roles,
			organizations: access.organizations
		});
	});

	// The console's sign-out ends the access token it signs out with at once, before the SSO's own
	// logout, which the person may leave unfinished, and which a misconfigured SSO may not tell the
	// platform of. The session stays the SSO's: signing in again gives another token.
	api.post('/logout', { preHandler: context.requirePerson }, async (request, reply) => {
		const { tokenHash, expiresAt } = getPerson(request);
		await context.revocations.revokeToken(tokenHash, expiresAt);
		return reply.code(204).send();
	});

	// The SSO ends a session, as the person signs out of Twake in another application: its logout
	// token, signed by the SSO, is the only credential, and names the session by its id.
	api.post('/backchannel-logout', async (request, reply) => {
		const body = logoutBodySchema.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });
		let sessionId: string;
		try {
			sessionId = await context.sso.verifyLogoutToken(body.data.logout_token);
		} catch (error: unknown) {
			context.logger.warn(
				{ requestId: request.id, error: summarizeError(error) },
				'console logout token refused'
			);
			return reply.code(400).send({ error: 'invalid_request' });
		}
		await context.revocations.revokeSession(sessionId);
		return reply.code(200).send();
	});
}
