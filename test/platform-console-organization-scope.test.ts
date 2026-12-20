import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { makeLogger, PLATFORM_SERVICE_NAME } from '../src/infra/logger.js';
import { refuseRoutesOutsideOrganizationScope } from '../src/platform/console/organization-scope.js';

// The check that every route naming an organization goes through the organization's scope, which
// runs for the scope's routes and for no other: a route registered anywhere else has none, and
// nothing else says it is missing, so the platform does not start with it.
describe('the routes that name an organization', () => {
	let app: FastifyInstance | null = null;

	// The console's API in a plugin of its own, as the platform registers it without waiting for
	// it, with the routes the test adds to it: the platform's start is where a refusal shows.
	const prepare = (register: (api: FastifyInstance) => void): FastifyInstance => {
		const instance = fastify();
		void instance.register(
			async (api) => {
				refuseRoutesOutsideOrganizationScope(api, makeLogger(PLATFORM_SERVICE_NAME, 'silent'));
				register(api);
			},
			{ prefix: '/console/api' }
		);
		app = instance;
		return instance;
	};

	afterEach(async () => {
		await app?.close().catch(() => undefined);
		app = null;
	});

	it.each([
		'/organizations/:organizationId/tenants',
		'/organizations/:organizationId',
		'/organizations/*'
	])('stop the platform at startup when %s is registered outside the scope', async (url) => {
		const instance = prepare((api) => {
			api.get(url, async () => ({ ok: true }));
		});

		await expect(instance.ready()).rejects.toThrow(
			'A route that names an organization goes in its scope'
		);
	});

	it('let the platform start when the scope holds them, and when they are the organizations as a whole', async () => {
		const instance = prepare((api) => {
			api.get('/organizations', async () => ({ ok: true }));
			void api.register(
				async (scope) => {
					scope.decorateRequest('organization', null);
					scope.get('/', async () => ({ ok: true }));
					scope.get('/tenants', async () => ({ ok: true }));
				},
				{ prefix: '/organizations/:organizationId' }
			);
		});

		await expect(instance.ready()).resolves.toBeDefined();
	});
});
