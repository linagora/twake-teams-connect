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
