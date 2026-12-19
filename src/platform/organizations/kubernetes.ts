import { readFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { z } from 'zod';

import type { Kubernetes } from '../config.js';

const REQUEST_TIMEOUT_MS = 15_000;
// A Secret another writer changed between a read and a write is read again, a few times.
const UPDATE_ATTEMPTS = 3;

export type SecretData = Readonly<Record<string, string>>;

// The Secrets of the organizations' namespace, read and written through Kubernetes' API with the
// platform's ServiceAccount. Data goes in and out as text, keyed as the Secret keys it.
export interface SecretsApi {
	// What a Secret holds, null when it does not exist.
	read(name: string): Promise<SecretData | null>;
	// Writes a Secret of the platform's own whole, whatever it held.
	write(name: string, data: SecretData, labels: Readonly<Record<string, string>>): Promise<void>;
	// Changes a Secret others write too from what it holds when read, null when it does not exist,
	// and writes the change only over that version, so that a change made meanwhile is never lost.
	update(name: string, change: (current: SecretData | null) => SecretData): Promise<void>;
	// Deletes a Secret of the platform's own; one already gone is no error.
	remove(name: string): Promise<void>;
}

// A call Kubernetes answered with an unexpected status. Its message names the call and the
// status, never the answer's body; its statusCode is what an error's summary reads.
export class KubernetesError extends Error {
	override readonly name = 'KubernetesError';
	constructor(
		operation: string,
		readonly statusCode: number
	) {
		super(`Kubernetes answered ${statusCode} to ${operation}`);
	}
}

const secretObject = z.looseObject({
	type: z.string().optional(),
	metadata: z.looseObject({
		resourceVersion: z.string().optional(),
		labels: z.record(z.string(), z.string()).optional()
	}),
	data: z.record(z.string(), z.string()).optional()
});

type SecretObject = z.infer<typeof secretObject>;

export function makeSecretsApi(kubernetes: Kubernetes): SecretsApi {
	const collection = `/api/v1/namespaces/${encodeURIComponent(kubernetes.namespace)}/secrets`;
	const call = (method: string, path: string, body?: unknown): Promise<KubernetesAnswer> =>
		callKubernetes(kubernetes, method, path, body);
	const pathOf = (name: string): string => `${collection}/${encodeURIComponent(name)}`;

	const read = async (name: string): Promise<SecretObject | null> => {
		const answer = await call('GET', pathOf(name));
		if (answer.status === 404) return null;
		const parsed = secretObject.safeParse(answer.body);
		if (answer.status !== 200 || !parsed.success) {
			throw new KubernetesError('a read of a Secret', answer.status);
		}
		return parsed.data;
	};
	// Creates the Secret, or replaces the version read: false when another writer came first.
	const store = async (
		name: string,
		current: SecretObject | null,
		data: SecretData,
		labels: Readonly<Record<string, string>>
	): Promise<boolean> => {
		const encoded = Object.fromEntries(
			Object.entries(data).map(([key, value]) => [
				key,
				Buffer.from(value, 'utf8').toString('base64')
			])
		);
		if (current === null) {
			const created = await call('POST', collection, {
				apiVersion: 'v1',
				kind: 'Secret',
				type: 'Opaque',
				metadata: { name, labels },
				data: encoded
			});
			if (created.status === 409) return false;
			if (created.status !== 201)
				throw new KubernetesError('a creation of a Secret', created.status);
			return true;
		}
		// The replacement keeps what others wrote in the Secret's metadata, adds the labels, and
		// names the version it replaces.
		const replaced = await call('PUT', pathOf(name), {
			apiVersion: 'v1',
			kind: 'Secret',
			type: current.type ?? 'Opaque',
			metadata: { ...current.metadata, name, labels: { ...current.metadata.labels, ...labels } },
			data: encoded
		});
		if (replaced.status === 409) return false;
		if (replaced.status !== 200) {
			throw new KubernetesError('a replacement of a Secret', replaced.status);
		}
		return true;
	};
	const writeFromRead = async (
		name: string,
		labels: Readonly<Record<string, string>>,
		change: (current: SecretData | null) => SecretData
	): Promise<void> => {
		for (let attempt = 1; attempt <= UPDATE_ATTEMPTS; attempt += 1) {
			const current = await read(name);
			const data = change(current === null ? null : decode(current.data ?? {}));
			if (await store(name, current, data, labels)) return;
		}
		throw new KubernetesError('a write of a Secret others kept changing', 409);
	};

	return {
		read: async (name) => {
			const current = await read(name);
			return current === null ? null : decode(current.data ?? {});
		},
		write: (name, data, labels) => writeFromRead(name, labels, () => data),
		update: (name, change) => writeFromRead(name, {}, change),
		remove: async (name) => {
			const answer = await call('DELETE', pathOf(name));
			if (answer.status !== 200 && answer.status !== 202 && answer.status !== 404) {
				throw new KubernetesError('a deletion of a Secret', answer.status);
			}
		}
	};
}

function decode(data: Readonly<Record<string, string>>): SecretData {
	return Object.fromEntries(
		Object.entries(data).map(([key, value]) => [key, Buffer.from(value, 'base64').toString('utf8')])
	);
}

interface KubernetesAnswer {
	readonly status: number;
	readonly body: unknown;
}

// Kubernetes' API with the ServiceAccount's token, read again at each call since Kubernetes
// renews it, over HTTPS with the cluster's authority, or over HTTP for the tests' fake.
async function callKubernetes(
	kubernetes: Kubernetes,
	method: string,
	path: string,
	body?: unknown
): Promise<KubernetesAnswer> {
	const url = new URL(path, kubernetes.apiUrl);
	const token = (await readFile(kubernetes.tokenFile, 'utf8')).trim();
	const payload = body === undefined ? undefined : JSON.stringify(body);
	const options: RequestOptions & { ca?: Buffer } = {
		method,
		headers: {
			authorization: `Bearer ${token}`,
			accept: 'application/json',
			...(payload === undefined
				? {}
				: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) })
		},
		timeout: REQUEST_TIMEOUT_MS
	};
	const isHttps = url.protocol === 'https:';
	if (isHttps) options.ca = await readFile(kubernetes.caFile);
	const response = await new Promise<IncomingMessage>((resolve, reject) => {
		const sent = (isHttps ? httpsRequest : httpRequest)(url, options, resolve);
		sent.on('timeout', () => sent.destroy(new Error('Kubernetes did not answer in time')));
		sent.on('error', reject);
		sent.end(payload);
	});
	const chunks: Buffer[] = [];
	for await (const chunk of response) chunks.push(chunk as Buffer);
	return {
		status: response.statusCode ?? 0,
		body: parseJson(Buffer.concat(chunks).toString('utf8'))
	};
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}
