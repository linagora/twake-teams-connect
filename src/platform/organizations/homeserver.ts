import { z } from 'zod';

import { readField } from '../../infra/errors.js';

// Where a Matrix homeserver says which versions of the client-server API it speaks, to anyone who
// asks: authentication is optional and the route is not rate-limited, and its `versions` is a list
// of strings (Matrix Specification v1.20, "Client-Server API", `GET /_matrix/client/versions`,
// https://spec.matrix.org/latest/client-server-api/#get_matrixclientversions, read 2026-12-20). A
// web server that is no homeserver does not answer it as one does.
const VERSIONS_PATH = '/_matrix/client/versions';
const CHECK_TIMEOUT_MS = 5_000;

const versionsAnswer = z.looseObject({ versions: z.array(z.string()).min(1) });

export type HomeserverCheck =
	| { readonly ok: true }
	// Why it is not, as the platform admin reads it: a call and a status, or the network's code,
	// never the homeserver's own words, which may carry a name.
	| { readonly ok: false; readonly reason: string };

// Whether a homeserver answers at the address a bridge would be created with. It asks nothing that
// needs a credential, follows no redirect, and keeps nothing of the answer but whether it is a
// homeserver's.
export async function checkHomeserver(homeserverUrl: string): Promise<HomeserverCheck> {
	let answer: Response;
	try {
		answer = await fetch(`${homeserverUrl.replace(/\/+$/, '')}${VERSIONS_PATH}`, {
			redirect: 'manual',
			signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
		});
	} catch (error: unknown) {
		return { ok: false, reason: describeNoAnswer(error) };
	}
	if (!answer.ok) {
		await answer.body?.cancel();
		return {
			ok: false,
			reason: `The homeserver answered ${answer.status} to its list of versions`
		};
	}
	const body: unknown = await answer.json().catch(() => null);
	return versionsAnswer.safeParse(body).success
		? { ok: true }
		: { ok: false, reason: "The homeserver's answer to its list of versions is not one" };
}

function describeNoAnswer(error: unknown): string {
	if (readField(error, 'name') === 'TimeoutError') {
		return `The homeserver did not answer in ${CHECK_TIMEOUT_MS / 1_000} seconds`;
	}
	// A failed fetch keeps the network's code in its cause.
	const code = readField(error, 'code') ?? readField(readField(error, 'cause'), 'code');
	return typeof code === 'string'
		? `The homeserver did not answer (${code})`
		: 'The homeserver did not answer';
}
