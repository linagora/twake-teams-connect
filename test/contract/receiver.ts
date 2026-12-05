import { fastify } from 'fastify';

export interface ReceiverUrls {
	readonly notificationUrl: string;
	readonly lifecycleNotificationUrl: string;
	// Fails every validation request: this receiver answers 403 to every request there.
	readonly refusingUrl: string;
}

export interface Receiver extends ReceiverUrls {
	close(): Promise<void>;
}

// A receiver of change notifications that answers each validation request with its token and
// accepts the rest, for the contract suite's subscriptions. It listens on the loopback interface,
// on the given port or on any free one.
export async function startReceiver(port = 0): Promise<Receiver> {
	const app = fastify({ logger: false });
	app.post('/refusing', async (_request, reply) => reply.code(403).send());
	app.post<{ Querystring: { validationToken?: string } }>('/*', async (request, reply) => {
		const token = request.query.validationToken;
		if (token === undefined) return reply.code(202).send();
		return reply.code(200).type('text/plain').send(token);
	});
	const address = await app.listen({ host: '127.0.0.1', port });
	return {
		...makeReceiverUrls(address),
		close: async () => {
			await app.close();
		}
	};
}

// A receiver's URLs under the address that reaches it.
export function makeReceiverUrls(baseUrl: string): ReceiverUrls {
	const base = baseUrl.replace(/\/+$/, '');
	return {
		notificationUrl: `${base}/notifications`,
		lifecycleNotificationUrl: `${base}/lifecycle`,
		refusingUrl: `${base}/refusing`
	};
}
