import {
	answerDirectorySearch,
	answerEntryChange,
	changeAllowlistRead,
	failAllowlistRead,
	withBridge,
	withDirectory,
	withDisabledPerson,
	withoutEntries,
	type EntryAnswer
} from '../helpers/allowlist-answers';
import { ALLOWLIST_TEXTS, type AllowlistTexts } from '../helpers/allowlist-texts';
import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { LOCALES, TEXTS } from '../helpers/texts';
import {
	findAddCancel,
	findAllowlistAdd,
	findAllowlistBridgeNotice,
	findAllowlistDirectoryNotice,
	findAllowlistEmpty,
	findAllowlistError,
	findAllowlistFailure,
	findAllowlistOutcome,
	findAllowlistRefresh,
	findAllowlistTable,
	findDialog,
	findEditCancel,
	findEntryDisabled,
	findEntryEdit,
	findEntryLeft,
	findEntryName,
	findEntrySubmit,
	findSearchFailure,
	findSearchInput,
	findSearchSubmit,
	openAllowlist
} from '../pages/allowlist';

// The states of the Allowlist section that the stack's fakes cannot give: a platform that does not
// answer, a directory that does not tell who the people are, a bridge that keeps stopping, no one on
// the allowlist, a change that does not end in the bridge running with it. The journey changes what
// the platform answers, in the browser (helpers/allowlist-answers.ts), and reads what the console
// says of it in each language: the platform's own answers have their black-box tests.
interface FailureCase {
	readonly name: string;
	readonly answer: EntryAnswer;
	readonly read: (texts: AllowlistTexts) => string;
}

const FAILURES: readonly FailureCase[] = [
	{
		name: 'a bridge that did not start again with a change that is saved',
		answer: { status: 502, body: { error: 'failed', step: 'restart', saved: true } },
		read: (texts) => texts.failure.stepSaved
	},
	{
		name: 'a bridge that did not start again, and a change that is not saved',
		answer: { status: 502, body: { error: 'failed', step: 'restart', saved: false } },
		read: (texts) => texts.failure.stepNotSaved
	},
	{
		name: 'a directory that does not answer',
		answer: { status: 503, body: { error: 'unavailable' } },
		read: (texts) => texts.failure.directory
	},
	{
		name: 'an entry that is not there any more',
		answer: { status: 404, body: { error: 'not found' } },
		read: (texts) => texts.failure.notFound
	},
	{
		name: 'a person the directory does not list',
		answer: { status: 422, body: { error: 'not listed' } },
		read: (texts) => texts.failure.notListed
	},
	{
		name: 'a platform that does not answer',
		answer: { status: null },
		read: (texts) => texts.failure.platform
	}
];

for (const locale of LOCALES) {
	const texts = ALLOWLIST_TEXTS[locale];
	const common = TEXTS[locale];

	test.describe(`in ${locale}`, () => {
		test.use({ locale: common.tag, timezoneId: 'UTC' });

		test('an organization admin is told that the platform does not answer, and asks again', async ({
			page,
			stack
		}) => {
			const { linked } = stack.allowlist.people;
			// The first read, and the two that the console asks again, fail.
			await failAllowlistRead(page, 3);
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);

			await expect(findAllowlistError(page)).toContainText(texts.platformMessage, {
				timeout: 30_000
			});
			await expectNoA11yViolations(page);
			await findAllowlistError(page).getByRole('button').click();

			await expect(findEntryName(page, linked.matrixUserId)).toHaveText(linked.name);
			await expect(findAllowlistError(page)).toHaveCount(0);
		});

		test('an organization admin is told why the directory does not name the people, and that no one is added from it', async ({
			page,
			stack
		}) => {
			const { linked, left } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await expect(findEntryName(page, linked.matrixUserId)).toHaveText(linked.name);
			await expect(findAllowlistDirectoryNotice(page)).toHaveCount(0);

			// Each state of the directory is read again with the refresh button.
			const states = [
				{ state: 'unavailable', canAdd: true },
				{ state: 'unknown', canAdd: false },
				{ state: 'unconfigured', canAdd: false }
			] as const;
			for (const { state, canAdd } of states) {
				await changeAllowlistRead(page, withDirectory(state));
				await findAllowlistRefresh(page).click();

				await expect(findAllowlistDirectoryNotice(page)).toHaveText(texts.directory[state]);
				// No one is named, and no one is told to have left: the platform cannot tell.
				await expect(findEntryName(page, linked.matrixUserId)).toHaveText(linked.matrixUserId);
				await expect(findEntryLeft(page, left.matrixUserId)).toHaveCount(0);
				await expect(findAllowlistAdd(page)).toBeEnabled({ enabled: canAdd });
				await expectNoA11yViolations(page);
			}

			// An entry whose person the directory does not name is still changed, under a title that names none.
			await findEntryEdit(page, linked.matrixUserId).click();
			await expect(findDialog(page)).toContainText(texts.form.editTitleUnnamed);
			await findEditCancel(page).click();
			await expect(findDialog(page)).toHaveCount(0);
		});

		test('an organization admin is told that the bridge keeps stopping, and that no one is on the allowlist', async ({
			page,
			stack
		}) => {
			const { linked } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await expect(findEntryName(page, linked.matrixUserId)).toHaveText(linked.name);

			await changeAllowlistRead(page, withBridge('failing'));
			await findAllowlistRefresh(page).click();
			// A bridge that keeps stopping still takes a change, which it may not apply.
			await expect(findAllowlistBridgeNotice(page)).toHaveText(texts.bridgeFailing);
			await expect(findEntryEdit(page, linked.matrixUserId)).toBeVisible();
			await expect(findAllowlistAdd(page)).toBeEnabled();
			await expectNoA11yViolations(page);

			await changeAllowlistRead(page, withoutEntries);
			await findAllowlistRefresh(page).click();
			await expect(findAllowlistEmpty(page)).toHaveText(texts.empty);
			await expect(findAllowlistTable(page)).toHaveCount(0);
			await expectNoA11yViolations(page);
		});

		test('an organization admin is told which person on the allowlist has a disabled account', async ({
			page,
			stack
		}) => {
			const { linked, unlinked } = stack.allowlist.people;
			await changeAllowlistRead(page, withDisabledPerson(linked.matrixUserId));
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);

			await expect(findEntryDisabled(page, linked.matrixUserId)).toHaveText(texts.disabled);
			await expect(findEntryDisabled(page, unlinked.matrixUserId)).toHaveCount(0);
			await expectNoA11yViolations(page);
		});

		test('an organization admin is told why a search of the directory gave nothing', async ({
			page,
			stack
		}) => {
			const { toPick } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findAllowlistAdd(page).click();

			await answerDirectorySearch(page, { status: 503, body: { error: 'unavailable' } });
			await findSearchInput(page).fill(toPick.name);
			await findSearchSubmit(page).click();
			await expect(findSearchFailure(page)).toHaveText(texts.search.directoryUnavailable);
			await expectNoA11yViolations(page);

			await answerDirectorySearch(page, { status: 500, body: { error: 'unavailable' } });
			await findSearchSubmit(page).click();
			await expect(findSearchFailure(page)).toHaveText(texts.platformMessage);

			await findAddCancel(page).click();
			await expect(findDialog(page)).toHaveCount(0);
		});

		test('an organization admin is told why a change did not end in the bridge running with it, and the form stays', async ({
			page,
			stack
		}) => {
			const { unlinked } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);

			for (const { name, answer, read } of FAILURES) {
				await answerEntryChange(page, answer);
				await findEntryEdit(page, unlinked.matrixUserId).click();
				await findEntrySubmit(page).click();

				await expect(findAllowlistFailure(page), name).toContainText(read(texts));
				// The reason takes the focus, since the button that asked is disabled meanwhile.
				await expect(findAllowlistFailure(page), name).toBeFocused();
				await expectNoA11yViolations(page);
				await findEditCancel(page).click();
				await expect(findDialog(page)).toHaveCount(0);
			}
		});

		test("an organization admin is told each of the bridge's refusals in their language, none in the platform's", async ({
			page,
			stack
		}) => {
			const { unlinked } = stack.allowlist.people;
			const codes = [
				'invalid email',
				'email taken',
				'no tenant',
				'unknown tenant',
				'foreign account',
				'malformed',
				'other'
			];
			await answerEntryChange(page, {
				status: 400,
				body: { error: 'invalid', issues: codes.map((code) => ({ code })) }
			});
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);

			await findEntryEdit(page, unlinked.matrixUserId).click();
			await findEntrySubmit(page).click();

			const failure = findAllowlistFailure(page);
			await expect(failure).toContainText(texts.refusedTitle);
			for (const reason of [
				texts.refused.invalidEmail,
				texts.emailTaken,
				texts.refused.noTenant,
				texts.refused.unknownTenant,
				texts.refused.foreignAccount,
				texts.refused.other
			]) {
				await expect(failure).toContainText(reason);
			}
			await expectNoA11yViolations(page);
		});

		test('an organization admin is told that a change changed nothing, and closes the notice', async ({
			page,
			stack
		}) => {
			const { unlinked } = stack.allowlist.people;
			await answerEntryChange(page, { status: 200, body: { changed: false } });
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);

			await findEntryEdit(page, unlinked.matrixUserId).click();
			await findEntrySubmit(page).click();

			await expect(findDialog(page)).toHaveCount(0);
			await expect(findAllowlistOutcome(page)).toContainText(
				texts.outcome.unchanged(unlinked.name)
			);
			await expectNoA11yViolations(page);
			await findAllowlistOutcome(page).getByRole('button').click();
			await expect(findAllowlistOutcome(page)).toHaveCount(0);
		});
	});
}
