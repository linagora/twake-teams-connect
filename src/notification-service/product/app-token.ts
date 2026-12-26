import type { AdapterResult } from '../../product/port.js';

// An app-only token, and how long Microsoft said it lasts.
export interface AppToken {
	readonly accessToken: string;
	readonly lifetimeMs: number;
}

// A token serves until nine tenths of its lifetime have passed, so that none expires on its way to
// Microsoft; the next call asks for a new one.
const SERVING_SHARE = 0.9;

// The Teams app's app-only token in a tenant, by the tenant's id. Microsoft gives one per tenant, at
// the tenant's own authority.
export type AppTokenSource = (tenantId: string) => Promise<AdapterResult<string>>;

// Each tenant's app-only token, kept in memory only, never stored nor logged: asked of Microsoft
// once, then again once it nears its expiry.
export function makeAppTokenSource(
	fetchToken: (tenantId: string) => Promise<AdapterResult<AppToken>>
): AppTokenSource {
	const sources = new Map<string, () => Promise<AdapterResult<string>>>();
	return (tenantId) => {
		const held = sources.get(tenantId);
		if (held !== undefined) return held();
		const source = makeTenantTokenSource(() => fetchToken(tenantId));
		sources.set(tenantId, source);
		return source();
	};
}

// Calls made while a token is asked for wait for it rather than ask again.
function makeTenantTokenSource(
	fetchToken: () => Promise<AdapterResult<AppToken>>
): () => Promise<AdapterResult<string>> {
	let cached: { readonly accessToken: string; readonly servesUntil: number } | null = null;
	let pending: Promise<AdapterResult<string>> | null = null;
	const renew = async (): Promise<AdapterResult<string>> => {
		const askedAt = Date.now();
		const fetched = await fetchToken();
		if (!fetched.ok) return fetched;
		const { accessToken, lifetimeMs } = fetched.value;
		cached = { accessToken, servesUntil: askedAt + lifetimeMs * SERVING_SHARE };
		return { ok: true, value: accessToken };
	};
	return async () => {
		if (cached !== null && Date.now() < cached.servesUntil) {
			return { ok: true, value: cached.accessToken };
		}
		pending ??= renew().finally(() => {
			pending = null;
		});
		return pending;
	};
}

// The health check of either adapter: Microsoft gives the app a token in the tenant that registers
// it, or the failure says why not.
export async function checkAppToken(
	fetchAppToken: AppTokenSource,
	appTenantId: string
): Promise<AdapterResult<null>> {
	const token = await fetchAppToken(appTenantId);
	return token.ok ? { ok: true, value: null } : token;
}
