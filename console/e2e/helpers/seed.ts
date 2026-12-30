import { randomBytes } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';

import type { Person, Stack } from './stack';

// An organization the stack's control plane deploys, which a journey made for itself: journeys run
// at once on one stack, and each acts on organizations of its own.
export interface SeededOrganization {
	readonly id: string;
	readonly domain: string;
	// The person whom the directory lists as its owner and the SSO's page offers, when the journey
	// asked for one, and the name the directory gives the organization.
	readonly admin: Person | null;
	readonly name: string | null;
}

export interface Seed {
	// A name that makes the id readable in the list, which a suffix of its own makes unique.
	readonly name: string;
	readonly status?: 'succeeded' | 'updating' | 'verifying' | 'failed';
	readonly suspended?: boolean;
	// The bridge the platform already has for it: one that waits for its home tenant, one whose
	// creation stopped at its registration, or one that has its home tenant and did not start, which
	// all take a deployment that failed.
	readonly bridge?: 'waiting' | 'failed registration' | 'failed start';
	// Whether that bridge has the organization's agreement, which it has unless a journey says not.
	readonly agreement?: boolean;
	// An organization admin of its own, who administers it alone.
	readonly admin?: { readonly name: string; readonly organizationName: string };
}

export async function seedOrganization(
	request: APIRequestContext,
	stack: Stack,
	seed: Seed
): Promise<SeededOrganization> {
	const id = `${seed.name}-${randomBytes(3).toString('hex')}`;
	const domain = `${id}.example.org`;
	const admin = seed.admin === undefined ? null : { ...seed.admin, email: `owner@${domain}` };
	const answer = await request.post(`${stack.controlUrl}/organizations`, {
		data: {
			id,
			domain,
			status: seed.status ?? 'succeeded',
			suspended: seed.suspended ?? false,
			bridge: seed.bridge ?? null,
			agreement: seed.agreement ?? true,
			admin
		}
	});
	if (answer.status() !== 201) {
		throw new Error(`The stack did not make the organization: ${String(answer.status())}`);
	}
	return {
		id,
		domain,
		admin: admin === null ? null : { email: admin.email, name: admin.name },
		name: admin === null ? null : admin.organizationName
	};
}

// The person who administers an organization that a journey made with one.
export function getAdmin(organization: SeededOrganization): Person {
	if (organization.admin === null) throw new Error('The organization has no admin');
	return organization.admin;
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
	organization: Pick<SeededOrganization, 'id' | 'domain'>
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
