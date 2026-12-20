import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';

import type { Logger } from '../../infra/logger.js';
import type { ConsoleConfig } from '../config.js';
import { CONSOLE_CALLBACK_PATH, CONSOLE_HOME_PATH } from './paths.js';

// What the console's build leaves of its page for the platform to fill in at each request: the nonce
// that lets its styles in (console/README.md).
const CSP_NONCE_PLACEHOLDER = '__CSP_NONCE__';

// The scopes the console asks the SSO for: who the person is, and their address and name.
const CONSOLE_SCOPE = 'openid email profile';

// A hashed file never changes under its name, as the build hashes each file's content.
const HASHED_FILE = /\.[0-9a-f]{8,}\.[A-Za-z0-9]+$/;
const FILE_EXTENSION = /\.[A-Za-z0-9]+$/;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.html': 'text/html; charset=utf-8',
	'.json': 'application/json',
	'.map': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.txt': 'text/plain; charset=utf-8',
	'.webmanifest': 'application/manifest+json'
};

// The console is never framed, never sends the address of its pages on, and runs nothing but its
// own scripts.
const SECURITY_HEADERS = {
	'x-frame-options': 'DENY',
	'x-content-type-options': 'nosniff',
	'referrer-policy': 'no-referrer',
	'cross-origin-opener-policy': 'same-origin',
	'cross-origin-resource-policy': 'same-origin',
	'permissions-policy': 'camera=(), microphone=(), geolocation=()'
};

interface ConsoleFile {
	readonly body: Buffer;
	readonly contentType: string;
	readonly cacheControl: string;
}

export interface ConsolePages {
	register(scope: FastifyInstance): void;
}

export interface ConsolePagesDeps {
	readonly config: ConsoleConfig;
	// Where browsers reach the platform, PLATFORM_PUBLIC_URL.
	readonly publicUrl: string;
	readonly logger: Logger;
}

// Reads the built console once, as the platform starts: it serves its files from memory, so that a
// request's path reads nothing from the disk, and stops when there is no console to serve.
export async function loadConsolePages(deps: ConsolePagesDeps): Promise<ConsolePages> {
	const { directory } = deps.config;
	let index: string;
	let files: ReadonlyMap<string, ConsoleFile>;
	try {
		index = await readFile(join(directory, 'index.html'), 'utf8');
		files = await readFiles(directory);
	} catch (error: unknown) {
		deps.logger.fatal({ directory }, 'no built console to serve in CONSOLE_DIR');
		throw error;
	}
	if (!index.includes(CSP_NONCE_PLACEHOLDER)) {
		deps.logger.fatal(
			{ directory },
			'no built console to serve in CONSOLE_DIR: no nonce in its page'
		);
		throw new Error('The console page has no place for its nonce');
	}
	const settings = Buffer.from(makeSettingsScript(deps), 'utf8');
	// The sign-in talks to the SSO from the browser, and to nothing else outside the platform.
	const connectSources = ["'self'", new URL(deps.config.issuer).origin];

	const sendFile = async (reply: FastifyReply, file: ConsoleFile): Promise<FastifyReply> =>
		reply
			.headers({ ...SECURITY_HEADERS, 'cache-control': file.cacheControl })
			.type(file.contentType)
			.send(file.body);
	const sendNotFound = async (reply: FastifyReply): Promise<FastifyReply> =>
		reply
			.code(404)
			.headers({ ...SECURITY_HEADERS, 'cache-control': 'no-store' })
			.send({
				error: 'not found'
			});
	const sendIndex = async (reply: FastifyReply): Promise<FastifyReply> => {
		const nonce = randomBytes(16).toString('base64');
		return reply
			.headers({
				...SECURITY_HEADERS,
				'cache-control': 'no-store',
				'content-security-policy': makeContentSecurityPolicy(connectSources, nonce)
			})
			.type('text/html; charset=utf-8')
			.send(index.replaceAll(CSP_NONCE_PLACEHOLDER, nonce));
	};

	return {
		register: (scope) => {
			scope.get('/', { prefixTrailingSlash: 'no-slash' }, async (_request, reply) =>
				reply.redirect(CONSOLE_HOME_PATH, 308)
			);
			scope.get('/', { prefixTrailingSlash: 'slash' }, async (_request, reply) => sendIndex(reply));
			scope.get('/env.js', async (_request, reply) =>
				sendFile(reply, {
					body: settings,
					contentType: CONTENT_TYPES['.js'] ?? 'text/javascript',
					cacheControl: 'no-store'
				})
			);
			for (const [path, file] of files) {
				scope.get(`/${path}`, async (_request, reply) => sendFile(reply, file));
			}
			// Any other page is one of the console's own routes, which its router handles, whatever its
			// last segment looks like: an organization's domain is one. A path that ends as a file of a
			// web page does, and any other request, is not found.
			scope.setNotFoundHandler(async (request, reply) => {
				const [path = ''] = request.url.split('?');
				const extension = FILE_EXTENSION.exec(path)?.[0] ?? '';
				if (request.method !== 'GET' || extension in CONTENT_TYPES) return sendNotFound(reply);
				return sendIndex(reply);
			});
		}
	};
}

async function readFiles(directory: string): Promise<ReadonlyMap<string, ConsoleFile>> {
	const files = new Map<string, ConsoleFile>();
	const entries = await readdir(directory, { recursive: true, withFileTypes: true });
	for (const entry of entries) {
		if (!entry.isFile()) continue;
		const path = relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/');
		// The page is served apart, with its nonce.
		if (path === 'index.html') continue;
		const extension = FILE_EXTENSION.exec(path)?.[0] ?? '';
		files.set(path, {
			body: await readFile(join(directory, path)),
			contentType: CONTENT_TYPES[extension] ?? 'application/octet-stream',
			cacheControl: HASHED_FILE.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'
		});
	}
	return files;
}

// The settings the console reads from `window` before it starts, so that one build runs in every
// environment (the twake-react-app standard, §8): where the SSO is and which client the console is.
function makeSettingsScript(deps: ConsolePagesDeps): string {
	const settings = {
		SSO_BASE_URL: deps.config.issuer,
		SSO_CLIENT_ID: deps.config.consoleClientId,
		SSO_SCOPE: CONSOLE_SCOPE,
		SSO_REDIRECT_URI: new URL(CONSOLE_CALLBACK_PATH, deps.publicUrl).href,
		SSO_POST_LOGOUT_REDIRECT: new URL(CONSOLE_HOME_PATH, deps.publicUrl).href
	};
	return `${Object.entries(settings)
		.map(([name, value]) => `window.${name} = ${JSON.stringify(value)};`)
		.join('\n')}\n`;
}

function makeContentSecurityPolicy(connectSources: readonly string[], nonce: string): string {
	return [
		"default-src 'none'",
		"base-uri 'none'",
		`connect-src ${connectSources.join(' ')}`,
		"font-src 'self'",
		"form-action 'none'",
		"frame-ancestors 'none'",
		"img-src 'self' data:",
		"manifest-src 'self'",
		"object-src 'none'",
		"script-src 'self'",
		`style-src 'self' 'nonce-${nonce}'`
	].join('; ');
}
