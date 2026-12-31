import { z } from 'zod';

import { allowlistSchema, normalizeName, tenantsSchema, type Tenant } from '../../config.js';
import type { Language } from '../../i18n/languages.js';
import type { TraceTarget, TraceTargetChange, TraceTargetKind } from '../schema.js';

// The settings of a bridge that a change can change, as its row holds them.
export interface BridgeSettings {
	readonly language: Language;
	readonly fileUrlsEnabled: boolean;
	readonly homeserverUrl: string;
	readonly homeserverUrlFollowsPattern: boolean | null;
	readonly tenants: unknown;
	readonly allowlist: unknown;
}

// The tenants a bridge holds: its home tenant and its partners, or its partners alone while it
// waits for its home tenant, as a bridge created without tenants does.
const heldTenantsSchema = z.object({
	home: tenantsSchema.shape.home.nullish(),
	partners: tenantsSchema.shape.partners
});

interface HeldTenant {
	readonly role: 'home' | 'partner';
	readonly tenant: Tenant;
}

// What the trace tells apart in a tenant: its role, its name and its email domains.
interface TenantFacts {
	readonly role: HeldTenant['role'];
	readonly name: string;
	readonly emailDomains: readonly string[];
}

// What the trace tells apart in an allowlist entry: the address its Teams accounts carry, and the
// tenants it names, by their ids, so that a tenant renamed changes no entry.
interface EntryFacts {
	readonly email: string;
	readonly tenantIds: readonly string[];
}

// A bridge before its first settings, which a creation gives it, holds none.
function listHeldTenants(settings: BridgeSettings | null): HeldTenant[] {
	if (settings === null) return [];
	const held = heldTenantsSchema.safeParse(settings.tenants);
	if (!held.success) return [];
	const { home, partners } = held.data;
	return [
		...(home === null || home === undefined
			? []
			: [{ role: 'home', tenant: home } satisfies HeldTenant]),
		...partners.map((tenant): HeldTenant => ({ role: 'partner', tenant }))
	];
}

function readTenants(settings: BridgeSettings | null): Map<string, TenantFacts> {
	return new Map(
		listHeldTenants(settings).map(({ role, tenant }) => [
			tenant.id,
			{
				role,
				name: tenant.name,
				emailDomains: tenant.emailDomains.map((domain) => domain.toLowerCase()).sort()
			}
		])
	);
}

function readEntries(settings: BridgeSettings | null): Map<string, EntryFacts> {
	if (settings === null) return new Map();
	const allowlist = allowlistSchema.safeParse(settings.allowlist);
	if (!allowlist.success) return new Map();
	const held = listHeldTenants(settings);
	const getTenantId = (name: string): string =>
		held.find(({ tenant }) => normalizeName(tenant.name) === normalizeName(name))?.tenant.id ??
		normalizeName(name);
	return new Map(
		allowlist.data.map((entry) => [
			entry.matrixUserId,
			{ email: entry.email, tenantIds: [...new Set(entry.tenants.map(getTenantId))].sort() }
		])
	);
}

function isSameList(before: readonly string[], after: readonly string[]): boolean {
	return before.length === after.length && before.every((item, index) => item === after[index]);
}

function isSameTenant(before: TenantFacts, after: TenantFacts): boolean {
	return (
		before.role === after.role &&
		before.name === after.name &&
		isSameList(before.emailDomains, after.emailDomains)
	);
}

function isSameEntry(before: EntryFacts, after: EntryFacts): boolean {
	return before.email === after.email && isSameList(before.tenantIds, after.tenantIds);
}

// What a change added to the map, changed in it and removed from it, in that order, each in the
// order of the map it comes from.
function computeTargets<Facts extends object>(
	kind: TraceTargetKind,
	before: ReadonlyMap<string, Facts>,
	after: ReadonlyMap<string, Facts>,
	isSame: (before: Facts, after: Facts) => boolean
): TraceTarget[] {
	const isChanged = (id: string): boolean => {
		const was = before.get(id);
		const is = after.get(id);
		return was !== undefined && is !== undefined && !isSame(was, is);
	};
	const makeTarget =
		(change: TraceTargetChange) =>
		(id: string): TraceTarget => ({ kind, id, change });
	return [
		...[...after.keys()].filter((id) => !before.has(id)).map(makeTarget('added')),
		...[...after.keys()].filter(isChanged).map(makeTarget('changed')),
		...[...before.keys()].filter((id) => !after.has(id)).map(makeTarget('removed'))
	];
}

// What a change of a bridge's settings touched in them: the tenants, then the allowlist entries,
// each added, changed or removed. A bridge without settings before has them all added.
function computeSettingsTargets(
	before: BridgeSettings | null,
	after: BridgeSettings
): TraceTarget[] {
	return [
		...computeTargets('tenant', readTenants(before), readTenants(after), isSameTenant),
		...computeTargets('matrix-user', readEntries(before), readEntries(after), isSameEntry)
	];
}

// What a change of a bridge's settings touched: the bridge, `changed` unless nothing was, and what
// the settings changed in. The bridge's language, whether it has file URLs, and its homeserver
// address, with whether it follows the pattern, are no targets of their own: a change of one of them
// changes the bridge.
export function computeChangeTargets(
	bridgeId: string,
	before: BridgeSettings,
	after: BridgeSettings
): TraceTarget[] {
	const touched = computeSettingsTargets(before, after);
	const isChanged =
		touched.length > 0 ||
		before.language !== after.language ||
		before.fileUrlsEnabled !== after.fileUrlsEnabled ||
		before.homeserverUrl !== after.homeserverUrl ||
		before.homeserverUrlFollowsPattern !== after.homeserverUrlFollowsPattern;
	return [{ kind: 'bridge', id: bridgeId, change: isChanged ? 'changed' : null }, ...touched];
}

// What a creation touched: the bridge, and the settings it starts with.
export function computeCreationTargets(
	bridge: BridgeSettings & { readonly id: string }
): TraceTarget[] {
	return [
		{ kind: 'bridge', id: bridge.id, change: 'added' },
		...computeSettingsTargets(null, bridge)
	];
}
