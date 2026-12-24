import type { TestProject } from 'vitest/node';

import { removeLeftoverContainers, type Container } from './docker.js';
import { startPostgres } from './postgres.js';

declare module 'vitest' {
	export interface ProvidedContext {
		postgresAdminUrl: string;
	}
}

let postgresContainer: Container | null = null;

export async function setup(project: TestProject): Promise<void> {
	await removeLeftoverContainers();
	const server = await startPostgres();
	postgresContainer = server.container;
	project.provide('postgresAdminUrl', server.adminUrl);
}

export async function teardown(): Promise<void> {
	await postgresContainer?.remove();
}
