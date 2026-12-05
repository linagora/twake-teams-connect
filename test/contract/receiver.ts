import { fastify } from 'fastify';

export interface Receiver {
	readonly notificationUrl: string;
	readonly lifecycleNotificationUrl: string;
	// Answers every request with 403, validation requests included.
	readonly refusingUrl: string;
	close(): Promise<void>;
}

// A receiver of change notifications that answers each validation request with its token and
// accepts the rest, for the contract suite's subscriptions.
export async function startReceiver(): Promise<Receiver> {
	const app = fastify({ logger: false });
	app.post('/refusing', async (_request, reply) => reply.code(403).send());
	app.post<{ Querystring: { validationToken?: string } }>('/*', async (request, reply) => {
		const token = request.query.validationToken;
		if (token === undefined) return reply.code(202).send();
		return reply.code(200).type('text/plain').send(token);
	});
	const address = await app.listen({ host: '127.0.0.1', port: 0 });
	return {
		notificationUrl: `${address}/notifications`,
		lifecycleNotificationUrl: `${address}/lifecycle`,
		refusingUrl: `${address}/refusing`,
		close: async () => {
			await app.close();
		}
	};
}
