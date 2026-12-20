import { fastify } from 'fastify';

import { LISTEN_HOST_FOR_CONTAINERS } from './synapse.js';

// A fake of a Matrix homeserver that answers what the platform asks of one before it creates an
// organization's bridge: the versions of the client-server API it speaks, which a homeserver gives
// to anyone, at any prefix it is served under. It is no Synapse, and runs no container: a bridge
// that waits for its home tenant registers nowhere and starts no process, so that nothing else of
// the homeserver is called. A test gives it the answer of a homeserver that does not do as it
// should.
export interface FakeHomeserver {
	// Where the platform reaches it, with no trailing slash.
	readonly url: string;
	// The paths it was asked for, in order, with the authorization header of each, which the
	// platform sends none of.
	readonly requests: readonly { readonly path: string; readonly authorization: string | null }[];
	// What it answers from now on.
	answerWith(behaviour: HomeserverBehaviour): void;
	close(): Promise<void>;
}

export type HomeserverBehaviour =
	// A list of versions, as a homeserver gives.
	| 'versions'
	// A status that is no success, with a Matrix error, as a homeserver that is starting or whose
	// proxy has no upstream gives.
	| { readonly status: number }
	// A success whose body is no list of versions, as any web server that is no homeserver gives.
	| 'not a homeserver';

export interface FakeHomeserverOptions {
	// The address it listens on: every address on Linux by default, where a container reaches it.
	readonly listenHost?: string;
}

export async function startFakeHomeserver(
	options: FakeHomeserverOptions = {}
): Promise<FakeHomeserver> {
	const requests: { path: string; authorization: string | null }[] = [];
	let behaviour: HomeserverBehaviour = 'versions';
	const app = fastify({ logger: false });
	app.get('/*', async (request, reply) => {
		requests.push({
			path: request.url,
			authorization: request.headers.authorization ?? null
		});
		if (!request.url.endsWith('/_matrix/client/versions')) {
			return reply.code(404).send({ errcode: 'M_UNRECOGNIZED', error: 'Unrecognized request' });
		}
		if (behaviour === 'versions') return reply.send({ versions: ['v1.1', 'v1.11'] });
		if (behaviour === 'not a homeserver') {
			return reply.type('text/html').send('<!doctype html><title>Welcome</title>');
		}
		return reply.code(behaviour.status).send({ errcode: 'M_UNKNOWN', error: 'Not today' });
	});
	await app.listen({ host: options.listenHost ?? LISTEN_HOST_FOR_CONTAINERS, port: 0 });
	const address = app.server.address();
	if (address === null || typeof address === 'string') throw new Error('The fake has no port');
	return {
		url: `http://127.0.0.1:${address.port}`,
		requests,
		answerWith: (next) => {
			behaviour = next;
		},
		close: () => app.close()
	};
}
