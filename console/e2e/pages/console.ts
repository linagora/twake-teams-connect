import type { Locator, Page } from '@playwright/test';

// The console's screens by their `data-testid`s, which pages/README.md lists.
export function findHomeTitle(page: Page): Locator {
	return page.getByTestId('home-title');
}

export function findHomeRole(page: Page): Locator {
	return page.getByTestId('home-role');
}

export function findPersonName(page: Page): Locator {
	return page.getByTestId('person-name');
}

export function findHomeOrganization(page: Page, organizationId: string): Locator {
	return page.getByTestId(`home-organization-${organizationId}`);
}

// When the certificates of LINAGORA's Microsoft apps end, on the home of a platform admin.
export function findCredentials(page: Page): Locator {
	return page.getByTestId('credentials');
}

export function findCredential(page: Page, credential: string): Locator {
	return page.getByTestId(`credential-${credential}`);
}

export function findCredentialsUnavailable(page: Page): Locator {
	return page.getByTestId('credentials-unavailable');
}

export function findPersonRole(page: Page): Locator {
	return page.getByTestId('person-role');
}

export function findSignOutButton(page: Page): Locator {
	return page.getByTestId('sign-out');
}

export function findNoRoleTitle(page: Page): Locator {
	return page.getByTestId('no-role-title');
}

export function findNoRoleMessage(page: Page): Locator {
	return page.getByTestId('no-role-message');
}

export function findNotFoundTitle(page: Page): Locator {
	return page.getByTestId('not-found-title');
}

export function findSignInFailedTitle(page: Page): Locator {
	return page.getByTestId('sign-in-failed-title');
}

export function findRetrySignInButton(page: Page): Locator {
	return page.getByTestId('retry-sign-in');
}

export function findSessionEndedTitle(page: Page): Locator {
	return page.getByTestId('session-ended-title');
}

export function findSignInAgainButton(page: Page): Locator {
	return page.getByTestId('sign-in-again');
}

export function findUnavailableTitle(page: Page): Locator {
	return page.getByTestId('unavailable-title');
}

export function findRetryPersonButton(page: Page): Locator {
	return page.getByTestId('retry-person');
}

export function findSkipLink(page: Page): Locator {
	return page.getByTestId('skip-link');
}

export function findNavigationLink(page: Page, section: string): Locator {
	return page.getByTestId(`nav-${section}`);
}

export function findOrganizationsTitle(page: Page): Locator {
	return page.getByTestId('organizations-title');
}

export function findOrganizationRow(page: Page, organizationId: string): Locator {
	return page.getByTestId(`organization-${organizationId}`);
}

export function findOrganizationDeployment(page: Page, organizationId: string): Locator {
	return page.getByTestId(`organization-${organizationId}-deployment`);
}

export function findOrganizationBridge(page: Page, organizationId: string): Locator {
	return page.getByTestId(`organization-${organizationId}-bridge`);
}

// The cells of a bridge's exits in a row and of its links.
export function findOrganizationExits(page: Page, organizationId: string): Locator {
	return page.getByTestId(`organization-${organizationId}-exits`);
}

export function findOrganizationLinks(page: Page, organizationId: string): Locator {
	return page.getByTestId(`organization-${organizationId}-links`);
}

export function findOrganizationsRefresh(page: Page): Locator {
	return page.getByTestId('organizations-refresh');
}

export function findCreateBridgeButton(page: Page, organizationId: string): Locator {
	return page.getByTestId(`create-bridge-${organizationId}`);
}

// The console shows one dialog at a time, which its title names.
export function findCreateBridgeDialog(page: Page): Locator {
	return page.getByRole('dialog');
}

export function findCreateBridgeOrganization(page: Page): Locator {
	return page.getByTestId('create-bridge-organization');
}

export type BridgeField = 'server-name' | 'homeserver-url' | 'twake-chat-url';

// The input of a value the platform admin corrects, and the error under it.
export function findBridgeField(page: Page, field: BridgeField): Locator {
	return page.getByTestId(`create-bridge-${field}`);
}

export function findBridgeFieldError(page: Page, field: BridgeField): Locator {
	return page.getByTestId(`create-bridge-${field}-error`);
}

export function findCreateBridgeSubmit(page: Page): Locator {
	return page.getByTestId('create-bridge-submit');
}

export function findCreateBridgeCancel(page: Page): Locator {
	return page.getByTestId('create-bridge-cancel');
}

export function findCreateBridgeClose(page: Page): Locator {
	return page.getByTestId('create-bridge-close');
}

export function findCreateBridgeFailure(page: Page): Locator {
	return page.getByTestId('create-bridge-failure');
}

export function findCreateBridgeDone(page: Page): Locator {
	return page.getByTestId('create-bridge-done');
}

export function findOrganizationTitle(page: Page): Locator {
	return page.getByTestId('organization-title');
}

export function findOrganizationDomain(page: Page): Locator {
	return page.getByTestId('organization-domain');
}

// The name of the organization that the navigation's group of its sections carries.
export function findNavigationOrganization(page: Page): Locator {
	return page.getByTestId('navigation-organization');
}

export function findBridgePanel(page: Page): Locator {
	return page.getByTestId('organization-bridge');
}

export function findBridgeState(page: Page): Locator {
	return page.getByTestId('bridge-state');
}

export function findBridgeNone(page: Page): Locator {
	return page.getByTestId('bridge-none');
}

export function findTenantsNoHome(page: Page): Locator {
	return page.getByTestId('tenants-no-home');
}

// A tenant of the organization, by its id.
export function findTenant(page: Page, tenantId: string): Locator {
	return page.getByTestId(`tenant-${tenantId}`);
}

export function findAdmins(page: Page): Locator {
	return page.getByTestId('admins-list').getByRole('listitem');
}

// What the admins' panel says in place of a list: the directory lists none (`listed`), does not
// answer (`unavailable`), does not know the organization (`unknown`) or is not set up
// (`unconfigured`).
export function findAdminsNotice(
	page: Page,
	state: 'listed' | 'unavailable' | 'unknown' | 'unconfigured'
): Locator {
	return page.getByTestId(`admins-${state}`);
}

// An admin of the organization, by their uid in the directory.
export function findAdmin(page: Page, uid: string): Locator {
	return page.getByTestId(`admin-${uid}`);
}

export function findAdminDisabled(page: Page, uid: string): Locator {
	return page.getByTestId(`admin-${uid}-disabled`);
}

export function findOrganizationUnknownTitle(page: Page): Locator {
	return page.getByTestId('organization-unknown-title');
}

export function findOrganizationForbiddenTitle(page: Page): Locator {
	return page.getByTestId('organization-forbidden-title');
}

export function findOrganizationBack(page: Page): Locator {
	return page.getByTestId('organization-back');
}

export function findTraceTitle(page: Page): Locator {
	return page.getByTestId('trace-title');
}

export function findTraceRefresh(page: Page): Locator {
	return page.getByTestId('trace-refresh');
}

export function findTraceFilterOrganization(page: Page): Locator {
	return page.getByTestId('trace-filter-organization');
}

export function findTraceFilterProblem(page: Page): Locator {
	return page.getByTestId('trace-filter-organization-error');
}

export function findTraceFilterSubmit(page: Page): Locator {
	return page.getByTestId('trace-filter-submit');
}

export function findTraceFilterClear(page: Page): Locator {
	return page.getByTestId('trace-filter-clear');
}

// The records of the table, newest first, each a row.
export function findTraceRows(page: Page): Locator {
	return page.getByTestId('trace-table').locator('tbody tr');
}

export type TraceCell = 'time' | 'author' | 'organization' | 'action' | 'targets' | 'outcome';

// One cell of a record's row, whose `data-testid` ends with its name.
export function findTraceCell(row: Locator, cell: TraceCell): Locator {
	return row.locator(`[data-testid$="-${cell}"]`);
}

export function findTraceOlder(page: Page): Locator {
	return page.getByTestId('trace-older');
}

export function findTraceEnd(page: Page): Locator {
	return page.getByTestId('trace-end');
}

export function findTraceEmpty(page: Page): Locator {
	return page.getByTestId('trace-empty');
}
