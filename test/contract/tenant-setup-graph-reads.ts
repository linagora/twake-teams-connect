import { z } from 'zod';

// What the tenant holds, read with a token of the run's own and Graph's calls of its own, apart from
// the code under test: a contract run that read the tenant through the code it checks would take that
// code's word for what it did. A call that fails throws, naming Graph's code and request id, never
// what the answer holds.

export interface TenantApplication {
	readonly id: string;
	readonly appId: string;
	readonly displayName: string;
	readonly assignmentRequired: boolean;
	readonly tags: readonly string[];
}

export interface TenantGrant {
	readonly id: string;
	readonly consentType: string;
	readonly principalId: string | null;
	readonly resourceId: string;
	readonly scope: string;
}

export interface TenantOrganizationRead {
	readonly id: string;
	readonly name: string;
	readonly verifiedDomains: readonly string[];
}

export interface TenantReader {
	readOrganization(): Promise<TenantOrganizationRead>;
	// The enterprise application of the app, or null where the tenant holds none.
	findApplication(appId: string): Promise<TenantApplication | null>;
	listGrants(applicationId: string): Promise<readonly TenantGrant[]>;
	// The object ids of the accounts that the application is assigned to.
	listAssignedIds(applicationId: string): Promise<readonly string[]>;
	// The object ids of the accounts that carry the address, as their mail or as their user principal name.
	findAccountIds(address: string): Promise<readonly string[]>;
	removeApplication(applicationId: string): Promise<void>;
	assign(applicationId: string, accountId: string): Promise<void>;
}

export interface TenantReaderDeps {
	readonly graphUrl: string;
	readonly getToken: () => Promise<string>;
	readonly sleep: (milliseconds: number) => Promise<void>;
}

const applicationsSchema = z.object({
	value: z.array(
		z.object({
			id: z.string().min(1),
			appId: z.string().min(1),
			displayName: z.string().nullish(),
			appRoleAssignmentRequired: z.boolean().optional(),
			tags: z.array(z.string()).default([])
		})
	)
});
const grantSchema = z.object({
	id: z.string().min(1),
	consentType: z.string(),
	principalId: z.string().nullish(),
	resourceId: z.string(),
	scope: z.string().nullish()
});
const assignmentSchema = z.object({ principalId: z.string().min(1) });
const accountSchema = z.object({ id: z.string().min(1) });
const organizationSchema = z.object({
	value: z.tuple([
		z.object({
			id: z.string().min(1),
			displayName: z.string().nullish(),
			verifiedDomains: z.array(z.object({ name: z.string().min(1) })).default([])
		})
	])
});
const errorSchema = z.object({ error: z.object({ code: z.string() }) });

// The access that an assignment gives where the app defines no role of its own.
const DEFAULT_ACCESS_ROLE = '00000000-0000-0000-0000-000000000000';

// A call that Graph throttles or fails is made again, as the code under test makes its own.
const ATTEMPTS = 4;
const MAX_WAIT_MS = 20_000;
const REQUEST_TIMEOUT_MS = 30_000;

export function makeTenantReader({ graphUrl, getToken, sleep }: TenantReaderDeps): TenantReader {
	const base = graphUrl.replace(/\/+$/, '');
	const call = async (
		method: 'GET' | 'POST' | 'DELETE',
		pathOrUrl: string,
		body?: object
	): Promise<unknown> => {
		const url = pathOrUrl.startsWith(base) ? pathOrUrl : `${base}${pathOrUrl}`;
		for (let attempt = 1; ; attempt += 1) {
			const response = await fetch(url, {
				method,
				headers: {
					authorization: `Bearer ${await getToken()}`,
					...(body === undefined ? {} : { 'content-type': 'application/json' })
				},
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
			});
			const text = await response.text();
			if (response.ok) return text === '' ? null : parseJson(text);
			const isBusy = response.status === 429 || response.status >= 500;
			if (isBusy && attempt < ATTEMPTS) {
				const asked = Number(response.headers.get('retry-after'));
				await sleep(
					Math.min(Number.isFinite(asked) && asked > 0 ? asked * 1_000 : 1_000, MAX_WAIT_MS)
				);
				continue;
			}
			const code = errorSchema.safeParse(parseJson(text)).data?.error.code ?? 'without a code';
			const requestId = response.headers.get('request-id') ?? 'none';
			const where = pathOrUrl.split('?')[0] ?? '';
			throw new Error(
				`Graph answered ${method} ${where} with ${response.status} ${code}, request ${requestId}`
			);
		}
	};
	// Every item of a collection, page after page: the next link is followed on Graph's own address
	// alone, so that the token goes nowhere else.
	const callEach = async <S extends z.ZodType>(path: string, schema: S): Promise<z.output<S>[]> => {
		const items: z.output<S>[] = [];
		let next: string | null = path;
		while (next !== null) {
			const page: unknown = await call('GET', next);
			const parsed = z
				.object({ value: z.array(schema), '@odata.nextLink': z.string().optional() })
				.parse(page);
			items.push(...parsed.value);
			const link: string | undefined = parsed['@odata.nextLink'];
			if (link !== undefined && !link.startsWith(base)) {
				throw new Error('Graph’s next page is at another address than its own');
			}
			next = link ?? null;
		}
		return items;
	};
	return {
		readOrganization: async () => {
			const answer = organizationSchema.parse(
				await call('GET', '/organization?$select=id,displayName,verifiedDomains')
			);
			const [organization] = answer.value;
			return {
				id: organization.id.toLowerCase(),
				name: organization.displayName ?? '',
				verifiedDomains: organization.verifiedDomains.map(({ name }) => name)
			};
		},
		findApplication: async (appId) => {
			const answer = applicationsSchema.parse(
				await call(
					'GET',
					`/servicePrincipals?$filter=${encodeURIComponent(`appId eq '${appId}'`)}&$select=id,appId,displayName,appRoleAssignmentRequired,tags`
				)
			);
			const found = answer.value[0];
			return found === undefined
				? null
				: {
						id: found.id,
						appId: found.appId,
						displayName: found.displayName ?? '',
						assignmentRequired: found.appRoleAssignmentRequired ?? false,
						tags: found.tags
					};
		},
		listGrants: async (applicationId) =>
			(
				await callEach(`/servicePrincipals/${applicationId}/oauth2PermissionGrants`, grantSchema)
			).map((grant) => ({
				id: grant.id,
				consentType: grant.consentType,
				principalId: grant.principalId ?? null,
				resourceId: grant.resourceId,
				scope: grant.scope ?? ''
			})),
		listAssignedIds: async (applicationId) =>
			(
				await callEach(
					`/servicePrincipals/${applicationId}/appRoleAssignedTo?$select=id,principalId`,
					assignmentSchema
				)
			).map(({ principalId }) => principalId),
		findAccountIds: async (address) => {
			const quoted = address.replaceAll("'", "''");
			const ids = new Set<string>();
			for (const property of ['mail', 'userPrincipalName']) {
				const found = await callEach(
					`/users?$filter=${encodeURIComponent(`${property} eq '${quoted}'`)}&$select=id`,
					accountSchema
				);
				for (const { id } of found) ids.add(id);
			}
			return [...ids];
		},
		removeApplication: async (applicationId) => {
			await call('DELETE', `/servicePrincipals/${applicationId}`);
		},
		assign: async (applicationId, accountId) => {
			await call('POST', `/servicePrincipals/${applicationId}/appRoleAssignedTo`, {
				principalId: accountId,
				resourceId: applicationId,
				appRoleId: DEFAULT_ACCESS_ROLE
			});
		}
	};
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}
