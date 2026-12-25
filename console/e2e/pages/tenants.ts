import type { Locator, Page } from '@playwright/test';

// The Tenants section, which pages/README.md lists.
export function findTenantsTitle(page: Page): Locator {
	return page.getByTestId('tenants-title');
}

export function findTenantsRefresh(page: Page): Locator {
	return page.getByTestId('tenants-refresh');
}

export function findTenantsStatusLabel(page: Page): Locator {
	return page.getByTestId('tenants-status-label');
}

export function findTenantsStatusDescription(page: Page): Locator {
	return page.getByTestId('tenants-status-description');
}

// What the last change of the tenants did, which a screen reader hears.
export function findTenantsFeedback(page: Page): Locator {
	return page.getByTestId('tenants-feedback');
}

export function findConnectedTenant(page: Page, tenantId: string): Locator {
	return page.getByTestId(`connected-tenant-${tenantId}`);
}

// The rows of the connected tenants, the ones that say there is none left out.
export function findConnectedTenants(page: Page): Locator {
	return page
		.getByTestId('connected-tenants')
		.locator('li[data-testid^="connected-tenant-"]:not([data-testid^="connected-tenants-"])');
}

export function findConnectedTenantsNoHome(page: Page): Locator {
	return page.getByTestId('connected-tenants-no-home');
}

export function findConnectedTenantsNoPartners(page: Page): Locator {
	return page.getByTestId('connected-tenants-no-partners');
}

export function findTenantCorrect(page: Page, tenantId: string): Locator {
	return page.getByTestId(`connected-tenant-${tenantId}-correct`);
}

export function findTenantDisconnect(page: Page, tenantId: string): Locator {
	return page.getByTestId(`connected-tenant-${tenantId}-disconnect`);
}

export function findTenantTodo(page: Page, tenantId: string): Locator {
	return page.getByTestId(`connected-tenant-${tenantId}-todo`);
}

// What the rows of the connected tenants say of the optional permissions that the last session of
// each found given: a row has the line only for a tenant that a session set up.
export function findTenantsOptionalConsents(page: Page): Locator {
	return page.locator('[data-testid^="connected-tenant-"][data-testid$="-optional-consents"]');
}

export function findAskHomeConnection(page: Page): Locator {
	return page.getByTestId('ask-connection-home');
}

export function findAskPartnerConnection(page: Page): Locator {
	return page.getByTestId('ask-connection-partner');
}

export function findHomeConnectedNote(page: Page): Locator {
	return page.getByTestId('connect-home-connected');
}

export function findConnectRefused(page: Page): Locator {
	return page.getByTestId('connect-refused');
}

export function findGivenConnectionTitle(page: Page): Locator {
	return page.getByTestId('given-connection-title');
}

export function findGivenConnectionUrl(page: Page): Locator {
	return page.getByTestId('given-connection-url');
}

export function findGivenConnectionCopy(page: Page): Locator {
	return page.getByTestId('given-connection-copy');
}

export function findGivenConnectionCopyStatus(page: Page): Locator {
	return page.getByTestId('given-connection-copy-status');
}

export function findGivenConnectionExpiry(page: Page): Locator {
	return page.getByTestId('given-connection-expiry');
}

export function findGivenConnectionHide(page: Page): Locator {
	return page.getByTestId('given-connection-hide');
}

export function findPendingConnections(page: Page): Locator {
	return page.getByTestId('pending-connections');
}

export function findPendingConnectionsEmpty(page: Page): Locator {
	return page.getByTestId('pending-connections-empty');
}

// The rows of the pending connection URLs, the table's heading left out.
export function findPendingRows(page: Page): Locator {
	return page.getByTestId('pending-connections-table').locator('tbody tr');
}

export function findPendingExpiry(page: Page, connectionId: string): Locator {
	return page.getByTestId(`pending-${connectionId}-expires`);
}

export function findPendingFailure(page: Page, connectionId: string): Locator {
	return page.getByTestId(`pending-${connectionId}-failure`);
}

export function findPendingRevoke(page: Page, connectionId: string): Locator {
	return page.getByTestId(`pending-${connectionId}-revoke`);
}

export function findPendingRevocation(page: Page): Locator {
	return page.getByTestId('pending-revocation');
}

export type TenantField = 'name' | 'domains';

export function findCorrectTenantField(page: Page, field: TenantField): Locator {
	return page.getByTestId(`correct-tenant-${field}`);
}

export function findCorrectTenantFieldError(page: Page, field: TenantField): Locator {
	return page.getByTestId(`correct-tenant-${field}-error`);
}

export function findCorrectTenantSubmit(page: Page): Locator {
	return page.getByTestId('correct-tenant-submit');
}

export function findCorrectTenantCancel(page: Page): Locator {
	return page.getByTestId('correct-tenant-cancel');
}

export function findCorrectTenantRefused(page: Page): Locator {
	return page.getByTestId('correct-tenant-refused');
}

// The tenant a dialog is about, which its title leaves out: a name may be long.
export function findCorrectTenantTenant(page: Page): Locator {
	return page.getByTestId('correct-tenant-tenant');
}

export function findDisconnectTenantTenant(page: Page): Locator {
	return page.getByTestId('disconnect-tenant-tenant');
}

export function findDisconnectTenantWarning(page: Page): Locator {
	return page.getByTestId('disconnect-tenant-warning');
}

export function findDisconnectTenantConfirm(page: Page): Locator {
	return page.getByTestId('disconnect-tenant-confirm');
}

export function findDisconnectTenantCancel(page: Page): Locator {
	return page.getByTestId('disconnect-tenant-cancel');
}

// A connection URL as the platform answered a click on a button that asks for one: its id, its
// address and its expiry. The page shows it only once the platform answered.
export interface AskedConnection {
	readonly id: string;
	readonly url: string;
	readonly expiresAt: string;
}

function isAskedConnection(value: unknown): value is AskedConnection {
	return (
		typeof value === 'object' &&
		value !== null &&
		'id' in value &&
		typeof value.id === 'string' &&
		'url' in value &&
		typeof value.url === 'string' &&
		'expiresAt' in value &&
		typeof value.expiresAt === 'string'
	);
}

export async function askConnectionUrl(page: Page, button: Locator): Promise<AskedConnection> {
	const [answered] = await Promise.all([
		page.waitForResponse(
			(response) =>
				response.url().endsWith('/connections') && response.request().method() === 'POST'
		),
		button.click()
	]);
	const body: unknown = await answered.json();
	const connection =
		typeof body === 'object' && body !== null && 'connection' in body ? body.connection : null;
	if (!isAskedConnection(connection)) throw new Error('The platform gave no connection URL');
	return connection;
}
