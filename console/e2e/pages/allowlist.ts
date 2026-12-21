import type { Locator, Page } from '@playwright/test';

import type { Person, Stack } from '../helpers/stack';
import { findNavigationLink } from './console';
import { signInAs } from './sso';

// Signs in as an organization's admin and opens the Allowlist section from the navigation.
export async function openAllowlist(page: Page, stack: Stack, admin: Person): Promise<void> {
	await page.goto(stack.consoleUrl);
	await signInAs(page, admin);
	await findNavigationLink(page, 'allowlist').click();
}

// The Allowlist section's screens by their `data-testid`s, which pages/README.md lists.
export function findAllowlistTitle(page: Page): Locator {
	return page.getByTestId('allowlist-title');
}

export function findAllowlistTable(page: Page): Locator {
	return page.getByTestId('allowlist-table');
}

export function findAllowlistEmpty(page: Page): Locator {
	return page.getByTestId('allowlist-empty');
}

// What the screen says in place of the list when the platform does not answer, with its retry button.
export function findAllowlistError(page: Page): Locator {
	return page.getByTestId('allowlist-error');
}

export function findAllowlistRefresh(page: Page): Locator {
	return page.getByTestId('allowlist-refresh');
}

export function findAllowlistAdd(page: Page): Locator {
	return page.getByTestId('allowlist-add');
}

// What the screen says once the bridge runs with a change.
export function findAllowlistOutcome(page: Page): Locator {
	return page.getByTestId('allowlist-outcome');
}

export function findAllowlistBridgeNotice(page: Page): Locator {
	return page.getByTestId('allowlist-bridge-notice');
}

export function findAllowlistDirectoryNotice(page: Page): Locator {
	return page.getByTestId('allowlist-directory-notice');
}

// An entry's row, by its Matrix account, and what a row holds.
export function findEntry(page: Page, matrixUserId: string): Locator {
	return page.getByTestId(`entry-${matrixUserId}`);
}

export function findEntryName(page: Page, matrixUserId: string): Locator {
	return page.getByTestId(`entry-${matrixUserId}-name`);
}

export function findEntryAddress(page: Page, matrixUserId: string): Locator {
	return page.getByTestId(`entry-${matrixUserId}-address`);
}

// The state of the person's link in a tenant, by the tenant's id.
export function findEntryLink(page: Page, matrixUserId: string, tenantId: string): Locator {
	return page.getByTestId(`entry-${matrixUserId}-link-${tenantId}`);
}

export function findEntryLeft(page: Page, matrixUserId: string): Locator {
	return page.getByTestId(`entry-${matrixUserId}-left`);
}

export function findEntryDisabled(page: Page, matrixUserId: string): Locator {
	return page.getByTestId(`entry-${matrixUserId}-disabled`);
}

export function findEntryEdit(page: Page, matrixUserId: string): Locator {
	return page.getByTestId(`entry-${matrixUserId}-edit`);
}

export function findEntryRemove(page: Page, matrixUserId: string): Locator {
	return page.getByTestId(`entry-${matrixUserId}-remove`);
}

// The dialogs. The console shows one at a time, which its title names.
export function findDialog(page: Page): Locator {
	return page.getByRole('dialog');
}

export function findSearchInput(page: Page): Locator {
	return page.getByTestId('search-input');
}

export function findSearchSubmit(page: Page): Locator {
	return page.getByTestId('search-submit');
}

export function findSearchError(page: Page): Locator {
	return page.getByTestId('search-error');
}

// The status that says how many people were found, that none was, or that the search goes on.
export function findSearchStatus(page: Page): Locator {
	return page.getByTestId('search-status');
}

export function findSearchResults(page: Page): Locator {
	return page.getByTestId('search-results').getByRole('listitem');
}

export function findSearchPick(page: Page, matrixUserId: string): Locator {
	return page.getByTestId(`search-result-${matrixUserId}-pick`);
}

export function findSearchAlready(page: Page, matrixUserId: string): Locator {
	return page.getByTestId(`search-result-${matrixUserId}-already`);
}

export function findSearchMore(page: Page): Locator {
	return page.getByTestId('search-more');
}

// Why a search did not give its page: the directory does not answer, or the platform does not.
export function findSearchFailure(page: Page): Locator {
	return page.getByTestId('search-failure');
}

export function findAddBack(page: Page): Locator {
	return page.getByTestId('add-back');
}

export function findAddCancel(page: Page): Locator {
	return page.getByTestId('add-cancel');
}

export function findEditCancel(page: Page): Locator {
	return page.getByTestId('edit-cancel');
}

// The form of an entry, added or changed: its two values and what is wrong with them.
export function findEntryPerson(page: Page): Locator {
	return page.getByTestId('entry-person');
}

export function findEntryAddressInput(page: Page): Locator {
	return page.getByTestId('entry-address');
}

export function findEntryAddressError(page: Page): Locator {
	return page.getByTestId('entry-address-error');
}

export function findEntryTenant(page: Page, tenantId: string): Locator {
	return page.getByTestId(`entry-tenant-${tenantId}`);
}

export function findEntryTenantsError(page: Page): Locator {
	return page.getByTestId('entry-tenants-error');
}

export function findEntrySubmit(page: Page): Locator {
	return page.getByTestId('entry-submit');
}

export function findEntryProgress(page: Page): Locator {
	return page.getByTestId('entry-progress');
}

// Why a change did not end in the bridge running with it.
export function findAllowlistFailure(page: Page): Locator {
	return page.getByTestId('allowlist-failure');
}

export function findRemoveConfirm(page: Page): Locator {
	return page.getByTestId('remove-confirm');
}

export function findRemoveCancel(page: Page): Locator {
	return page.getByTestId('remove-cancel');
}

// The status that says the bridge applies the removal.
export function findRemoveProgress(page: Page): Locator {
	return page.getByTestId('remove-progress');
}

export function findRemoveLeft(page: Page): Locator {
	return page.getByTestId('remove-left');
}
