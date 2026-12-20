import { randomBytes } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';

import type { Stack } from './stack';

// An organization the stack's control plane deploys, which a journey made for itself: journeys run
// at once on one stack, and each acts on organizations of its own.
export interface SeededOrganization {
	readonly id: string;
	readonly domain: string;
}

export interface Seed {
	// A name that makes the id readable in the list, which a suffix of its own makes unique.
	readonly name: string;
	readonly status?: 'succeeded' | 'updating' | 'verifying' | 'failed';
	readonly suspended?: boolean;
	// The bridge the platform already has for it: one that waits for its home tenant, or one whose
	// creation stopped at its registration, which takes a deployment that failed.
	readonly bridge?: 'waiting' | 'failed registration';
}

export async function seedOrganization(
	request: APIRequestContext,
	stack: Stack,
	seed: Seed
): Promise<SeededOrganization> {
	const id = `${seed.name}-${randomBytes(3).toString('hex')}`;
	const domain = `${id}.example.org`;
	const answer = await request.post(`${stack.controlUrl}/organizations`, {
		data: {
			id,
			domain,
			status: seed.status ?? 'succeeded',
			suspended: seed.suspended ?? false,
			bridge: seed.bridge ?? null
		}
	});
	if (answer.status() !== 201) {
		throw new Error(`The stack did not make the organization: ${String(answer.status())}`);
	}
	return { id, domain };
}

// Changes the command line made to an organization, which the trace shows: the stack makes each as a
// creation the admin API refuses, and the trace records all the same. They come before whatever the
// journey does next, so that what the journey does is the newest.
export async function seedChanges(
	request: APIRequestContext,
	stack: Stack,
	organization: SeededOrganization,
	count: number
): Promise<void> {
	const answer = await request.post(`${stack.controlUrl}/changes`, {
		data: { organization: organization.id, count }
	});
	if (answer.status() !== 201) {
		throw new Error(`The stack did not make the changes: ${String(answer.status())}`);
	}
}

// What the console proposes for an organization's bridge, which the stack's patterns give.
export function computeProposal(
	stack: Stack,
	organization: SeededOrganization
): { readonly serverName: string; readonly homeserverUrl: string; readonly twakeChatUrl: string } {
	const fill = (pattern: string): string =>
		pattern
			.replaceAll('{organization}', organization.id)
			.replaceAll('{domain}', organization.domain);
	return {
		serverName: organization.domain,
		homeserverUrl: fill(stack.organizations.homeserverUrlPattern),
		twakeChatUrl: fill(stack.organizations.twakeChatUrlPattern)
	};
}
