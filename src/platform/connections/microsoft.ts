import { z } from 'zod';

import type { Logger } from '../../infra/logger.js';
import { makeUrlUnder } from '../../infra/url.js';
import { fetchGraph, fetchTokenAnswer, type MicrosoftDeps } from '../../product/graph/client.js';
import { toAdapterFailure, toTokenFailure } from '../../product/graph/protocol.js';
import type { AdapterResult } from '../../product/port.js';
import type { PlatformConfig } from '../config.js';
import type { TenantOrganization } from './tenants.js';

// The consent is asked for the permissions the app's registration lists, which the platform's
// script declares: "If you've used a static (`/.default`) value, it will function like the v1.0
// admin consent endpoint and request consent for all scopes found in the required permissions"
// (Microsoft identity platform admin consent protocols, updated 2026-12-05, read 2026-12-20). A
// dynamic scope the registration did not list ended on an error page in the run of 2026-12-14
// (docs/setup-m365.md).
const CONSENT_SCOPE = 'https://graph.microsoft.com/.default';

// The sign-in that follows reads the tenant's organization: "Applications granted the User.Read
// permission are able to read only the id, displayName, and verifiedDomains properties of the
// organization" (List organizations, updated 2026-05-14, read 2026-12-20), which needs no admin
// consent (Microsoft Graph permissions reference, updated 2026-12-03, read 2026-12-20).
const SIGN_IN_SCOPE = 'User.Read';

// The consent's answer comes back here, and the sign-in's: both are redirect URIs of the platform's
// app registration, which its script lists.
export function makeConsentRedirectUri(publicUrl: string): string {
	return makeUrlUnder(publicUrl, 'connect/consent/callback').toString();
}

export function makeSignInRedirectUri(publicUrl: string): string {
	return makeUrlUnder(publicUrl, 'connect/signin/callback').toString();
}

export interface TenantSignIn {
	readonly tenantId: string;
	readonly state: string;
	readonly codeChallenge: string;
}

export interface TenantCodeRedemption {
	readonly tenantId: string;
	readonly code: string;
	readonly codeVerifier: string;
}

// What the platform asks of Microsoft to connect a tenant: the addresses of the two pages the tenant
// admin goes through, and the tenant's organization once they signed in. It keeps no token.
export interface ConnectionMicrosoft {
	// The admin consent page, at `organizations`: the tenant is the one the administrator signs in to,
	// which Microsoft's answer then names.
	makeConsentUrl(state: string): string;
	// The sign-in page of the tenant that consented.
	makeSignInUrl(request: TenantSignIn): string;
	readOrganization(request: TenantCodeRedemption): Promise<AdapterResult<TenantOrganization>>;
}

export const accessTokenSchema = z
	.object({ access_token: z.string().min(1) })
	.transform(({ access_token: accessToken }) => ({ accessToken }));

export const organizationSchema = z
	.object({
		value: z.tuple([
			z.object({
				id: z.string().min(1),
				displayName: z.string().nullish(),
				verifiedDomains: z.array(z.object({ name: z.string().min(1) })).default([])
			})
		])
	})
	.transform(({ value: [organization] }): TenantOrganization => ({
		id: organization.id,
		displayName: organization.displayName ?? null,
		verifiedDomains: organization.verifiedDomains.map(({ name }) => name)
	}));

export function makeConnectionMicrosoft(
	config: PlatformConfig,
	logger: Logger
): ConnectionMicrosoft {
	const { client, authorityUrl, graphUrl } = config.microsoft;
	const deps: MicrosoftDeps = { client, logger, authorityUrl, graphUrl };
	const consentRedirectUri = makeConsentRedirectUri(config.publicUrl);
	const signInRedirectUri = makeSignInRedirectUri(config.publicUrl);
	return {
		makeConsentUrl: (state) => {
			const url = makeUrlUnder(authorityUrl, 'organizations/v2.0/adminconsent');
			url.search = new URLSearchParams({
				client_id: client.clientId,
				scope: CONSENT_SCOPE,
				redirect_uri: consentRedirectUri,
				state
			}).toString();
			return url.toString();
		},
		makeSignInUrl: ({ tenantId, state, codeChallenge }) => {
			const url = makeUrlUnder(
				authorityUrl,
				`${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize`
			);
			url.search = new URLSearchParams({
				client_id: client.clientId,
				response_type: 'code',
				redirect_uri: signInRedirectUri,
				response_mode: 'query',
				scope: SIGN_IN_SCOPE,
				state,
				code_challenge: codeChallenge,
				code_challenge_method: 'S256'
			}).toString();
			return url.toString();
		},
		readOrganization: async ({ tenantId, code, codeVerifier }) => {
			const tokens = await fetchTokenAnswer(
				deps,
				'readOrganization',
				tenantId,
				[SIGN_IN_SCOPE],
				{
					grant_type: 'authorization_code',
					code,
					redirect_uri: signInRedirectUri,
					code_verifier: codeVerifier
				},
				accessTokenSchema
			);
			if (!tokens.ok) return toTokenFailure(tokens.failure);
			const organization = await fetchGraph(
				deps,
				'readOrganization',
				tokens.value.accessToken,
				{
					method: 'GET',
					path: '/organization',
					query: { $select: 'id,displayName,verifiedDomains' }
				},
				organizationSchema
			);
			return organization.ok
				? { ok: true, value: organization.value }
				: toAdapterFailure(organization.failure);
		}
	};
}
