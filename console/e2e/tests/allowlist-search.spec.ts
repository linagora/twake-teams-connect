import type { Locator } from '@playwright/test';

import { answerDirectorySearch, DIRECTORY_SEARCH } from '../helpers/allowlist-answers';
import { ALLOWLIST_TEXTS } from '../helpers/allowlist-texts';
import {
	freezeTimers,
	holdDirectorySearch,
	waitForSearch,
	watchDirectorySearches
} from '../helpers/directory-searches';
import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { LOCALES, TEXTS } from '../helpers/texts';
import {
	findAllowlistAdd,
	findSearchAlready,
	findSearchError,
	findSearchFailure,
	findSearchInput,
	findSearchPick,
	findSearchResults,
	findSearchStatus,
	findSearchSubmit,
	openAllowlist
} from '../pages/allowlist';

// The search of the dialog that adds a person starts by itself, as the typing pauses. A journey says
// how long each pause lasts by stopping the page's timers (helpers/directory-searches.ts) and moving
// the clock itself, so that no key is a second late on a loaded machine and none a second early on a
// free one. A key that follows another within 200 ms is one that a person who types does not pause
// for, and a pause of a second is longer than the page's, and as short as a person who waits for the
// results would wait.
const KEY_GAP_MS = 200;
const PAUSE_MS = 1_000;
// What the platform's route takes of a search at most.
const SEARCH_MAX_LENGTH = 100;

// Where the top of the field is on the screen.
async function readTop(field: Locator): Promise<number> {
	const box = await field.boundingBox();
	if (box === null) throw new Error('The field is not on the screen.');
	return box.y;
}

for (const locale of LOCALES) {
	const texts = ALLOWLIST_TEXTS[locale];
	const common = TEXTS[locale];

	test.describe(`in ${locale}`, () => {
		test.use({ locale: common.tag });

		test('an organization admin types a name, and the directory is searched once the typing pauses, not at each key', async ({
			page,
			stack
		}) => {
			const { toPick } = stack.allowlist.people;
			const first = toPick.name.slice(0, 1);
			const others = [...toPick.name.slice(1)];
			const searches = watchDirectorySearches(page);
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findAllowlistAdd(page).click();
			await expect(findSearchInput(page)).toBeFocused();
			// The field says what it takes, and that the search starts as the text is typed.
			await expect(findSearchInput(page)).toHaveAccessibleDescription(texts.search.hint);
			await expectNoA11yViolations(page);
			const restingTop = await readTop(findSearchInput(page));
			await freezeTimers(page);

			// A character is too little to search for: no pause, however long, starts a search or says a word.
			await findSearchInput(page).pressSequentially(first);
			await page.clock.runFor(10 * PAUSE_MS);
			expect(searches()).toEqual([]);
			await expect(findSearchError(page)).toHaveCount(0);
			await expect(findSearchStatus(page)).toHaveText('');

			// Each key restarts the pause: a name typed to its end, a key after another, is no search until
			// the typing stops, however long it takes.
			for (const key of others) {
				await findSearchInput(page).pressSequentially(key);
				await page.clock.runFor(KEY_GAP_MS);
			}
			expect(searches()).toEqual([]);
			await expect(findSearchInput(page)).toHaveValue(toPick.name);

			// The typing stops: the directory is asked for the whole name, once, with no click and no Enter.
			const asked = waitForSearch(page, toPick.name);
			await page.clock.runFor(PAUSE_MS);
			await asked;
			await page.clock.resume();
			await expect(findSearchPick(page, toPick.matrixUserId)).toHaveText(texts.search.pick);
			await expect(findSearchStatus(page)).toHaveText(texts.search.results(1));
			await expectNoA11yViolations(page);
			// The list has come and the field is where it was: the dialog is anchored to the top of the
			// screen, so that what is typed in does not move while the results come and go.
			expect(await readTop(findSearchInput(page))).toBe(restingTop);

			// A space after the name is no other text to search for, and the pause that follows starts no
			// other search.
			await findSearchInput(page).pressSequentially(' ');
			await page.clock.fastForward(10 * PAUSE_MS);
			await expect(findSearchPick(page, toPick.matrixUserId)).toBeVisible();
			expect(searches()).toEqual([toPick.name]);
		});

		test('an organization admin who asks with the Enter key or the Search button is not made to wait for a pause', async ({
			page,
			stack
		}) => {
			const { linked, toPick } = stack.allowlist.people;
			const searches = watchDirectorySearches(page);
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findAllowlistAdd(page).click();
			// No pause ends in this journey: a search that starts is one that was asked for.
			await freezeTimers(page);

			await findSearchInput(page).fill(linked.name);
			const byEnter = waitForSearch(page, linked.name);
			await findSearchInput(page).press('Enter');
			await byEnter;

			await findSearchInput(page).fill(toPick.name);
			const byClick = waitForSearch(page, toPick.name);
			await findSearchSubmit(page).click();
			await byClick;

			// The page runs again, and shows the answer to the last ask alone.
			await page.clock.resume();
			await expect(findSearchPick(page, toPick.matrixUserId)).toBeVisible();
			await expect(findSearchResults(page)).toHaveCount(1);
			await expect(findSearchAlready(page, linked.matrixUserId)).toHaveCount(0);
			await expectNoA11yViolations(page);
			// What was asked for is not asked again as the pauses that began end.
			await page.clock.fastForward(10 * PAUSE_MS);
			expect(searches()).toEqual([linked.name, toPick.name]);
		});

		test('an organization admin who types on while a search runs sees the results of the last search alone', async ({
			page,
			stack
		}) => {
			const { family, toPick } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findAllowlistAdd(page).click();

			// The first search is slow: the directory has answered, and the answer waits.
			const answerFirst = await holdDirectorySearch(page, family.search);
			const firstAsked = waitForSearch(page, family.search);
			await findSearchInput(page).fill(family.search);
			await firstAsked;
			await expect(findSearchStatus(page)).toHaveText(texts.search.progress);

			// The admin types on, and the search for what they typed answers first.
			await findSearchInput(page).fill(toPick.name);
			await expect(findSearchPick(page, toPick.matrixUserId)).toBeVisible();
			await expect(findSearchStatus(page)).toHaveText(texts.search.results(1));

			// The first answer comes, late: its ten people are not shown.
			await answerFirst();
			await expect(findSearchResults(page)).toHaveCount(1);
			await expect(findSearchStatus(page)).toHaveText(texts.search.results(1));
			await expect(findSearchPick(page, toPick.matrixUserId)).toBeVisible();
			await expectNoA11yViolations(page);
		});

		test('an organization admin who erases what they typed while a search runs sees none of its results', async ({
			page,
			stack
		}) => {
			const { family } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findAllowlistAdd(page).click();
			const answer = await holdDirectorySearch(page, family.search);
			const asked = waitForSearch(page, family.search);
			await findSearchInput(page).fill(family.search);
			await asked;
			await expect(findSearchStatus(page)).toHaveText(texts.search.progress);

			// A text that is too short to search for ends the search that runs: nothing waits for it.
			await findSearchInput(page).fill('m');
			await expect(findSearchStatus(page)).toHaveText('');

			await answer();
			await expect(findSearchResults(page)).toHaveCount(0);
			await expect(findSearchStatus(page)).toHaveText('');
			await expect(findSearchFailure(page)).toHaveCount(0);
			await expect(findSearchError(page)).toHaveCount(0);
			await expectNoA11yViolations(page);
		});

		test('an organization admin whose search failed types the end of the text again, and the directory is asked again', async ({
			page,
			stack
		}) => {
			const { toPick } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findAllowlistAdd(page).click();

			await answerDirectorySearch(page, { status: 503, body: { error: 'unavailable' } });
			await findSearchInput(page).fill(toPick.name);
			await expect(findSearchFailure(page)).toHaveText(texts.search.directoryUnavailable);

			// The directory answers again, and the text is what it was once the person has typed it again.
			await page.unroute(DIRECTORY_SEARCH);
			await findSearchInput(page).press('Backspace');
			await findSearchInput(page).pressSequentially(toPick.name.slice(-1));
			await expect(findSearchInput(page)).toHaveValue(toPick.name);
			await expect(findSearchPick(page, toPick.matrixUserId)).toBeVisible();
			await expect(findSearchFailure(page)).toHaveCount(0);
			await expectNoA11yViolations(page);
		});

		test('an organization admin who types more than the directory takes has the first hundred characters searched', async ({
			page,
			stack
		}) => {
			const searches = watchDirectorySearches(page);
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findAllowlistAdd(page).click();

			const text = 'x'.repeat(SEARCH_MAX_LENGTH + 1);
			await findSearchInput(page).fill(text);
			await expect(findSearchInput(page)).toHaveValue(text.slice(0, SEARCH_MAX_LENGTH));
			await expect(findSearchStatus(page)).toHaveText(texts.search.none);
			await expect(findSearchFailure(page)).toHaveCount(0);
			expect(searches()).toEqual([text.slice(0, SEARCH_MAX_LENGTH)]);
		});
	});
}
