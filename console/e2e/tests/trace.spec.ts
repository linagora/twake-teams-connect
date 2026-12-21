import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { computeProposal, seedChanges, seedOrganization } from '../helpers/seed';
import { LOCALES, TEXTS } from '../helpers/texts';
import {
	findBridgeField,
	findCreateBridgeButton,
	findCreateBridgeClose,
	findCreateBridgeDone,
	findCreateBridgeFailure,
	findCreateBridgeSubmit,
	findNavigationLink,
	findTraceCell,
	findTraceEmpty,
	findTraceEnd,
	findTraceFilterClear,
	findTraceFilterOrganization,
	findTraceFilterProblem,
	findTraceFilterSubmit,
	findTraceOlder,
	findTraceRefresh,
	findTraceRows,
	findTraceTitle
} from '../pages/console';
import { signInAs } from '../pages/sso';

// The Trace section shows a page of this many records, and asks for the next when a person does.
const PAGE_SIZE = 25;
// What a record's time can be off by from the moment a journey reads it: it was made a moment ago.
const RECENT_MS = 5 * 60_000;

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

for (const locale of LOCALES) {
	const texts = TEXTS[locale];
	const { trace } = texts;

	test.describe(`in ${locale}`, () => {
		test.use({ locale: texts.tag });

		test('a platform admin reads, in the trace, the changes they made and those of the command line, newest first, for every organization and for one, a page at a time', async ({
			page,
			request,
			stack
		}) => {
			const admin = stack.persons.platformAdmin;
			const organization = await seedOrganization(request, stack, { name: 'wayne' });
			const proposal = computeProposal(stack, organization);
			// Twenty-six refusals of the command line come before what the person does below, so that
			// the organization's records are more than a page and what they do is the first.
			await seedChanges(request, stack, organization, PAGE_SIZE + 1);
			await page.goto(stack.consoleUrl);
			await signInAs(page, admin);

			// The person asks for the organization's bridge twice: a homeserver that does not answer
			// stops the first, and the second ends in the bridge.
			await findNavigationLink(page, 'organizations').click();
			await findCreateBridgeButton(page, organization.id).click();
			await findBridgeField(page, 'homeserver-url').fill(
				stack.organizations.unreachableHomeserverUrl
			);
			await findCreateBridgeSubmit(page).click();
			await expect(findCreateBridgeFailure(page)).toBeVisible();
			await findBridgeField(page, 'homeserver-url').fill(proposal.homeserverUrl);
			await findCreateBridgeSubmit(page).click();
			await expect(findCreateBridgeDone(page)).toBeVisible();
			await findCreateBridgeClose(page).click();

			await findNavigationLink(page, 'trace').click();

			await expect(findTraceTitle(page)).toHaveText(trace.title);
			await expect(page).toHaveTitle(trace.windowTitle);
			await expect(findNavigationLink(page, 'trace')).toHaveAttribute('aria-current', 'page');
			// Every organization, newest first: the times never go up from a row to the next. Other
			// journeys make records at the same time, so that no row here is this journey's alone.
			await expect(findTraceRows(page).first()).toBeVisible();
			const times = await findTraceRows(page)
				.locator('time')
				.evaluateAll((elements) => elements.map((element) => element.getAttribute('datetime')));
			expect(times.length).toBeGreaterThan(0);
			expect(times).toEqual([...times].sort().reverse());
			// The table scrolls inside its region on a narrow screen, and the page does not.
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				await page.evaluate(() => window.innerWidth)
			);
			await expectNoA11yViolations(page);

			// The id of an organization, in a row, narrows the trace to it. Any row's will do: what the
			// journey checks is that every row that stays is that organization's, whichever it is.
			await findTraceRows(page).getByRole('link').first().click();
			await expect(page).toHaveURL(/[?&]organization=[^&]+$/);
			const linkedId = new URL(page.url()).searchParams.get('organization') ?? '';
			expect(linkedId).not.toBe('');
			// The address changes before the screen does, so that the journey waits for the screen: the
			// form is the one of the organization, and the rows that come are its.
			await expect(findTraceFilterOrganization(page)).toHaveValue(linkedId);
			await expect(findTraceFilterClear(page)).toBeVisible();
			await expect(findTraceRows(page).first()).toBeVisible();
			await expect(
				findTraceRows(page)
					.locator('[data-testid$="-organization"]')
					.filter({ hasNotText: new RegExp(`^${escapeRegExp(linkedId)}$`) })
			).toHaveCount(0);
			// The same for the way back: the form that the address remounts is the one to type in, and
			// the person who types before it is there types into the form that goes.
			await findTraceFilterClear(page).click();
			await expect(page).not.toHaveURL(/organization=/);
			await expect(findTraceFilterClear(page)).toBeHidden();
			await expect(findTraceFilterOrganization(page)).toHaveValue('');

			// For the organization, the filter takes the id as it is typed, and refuses what is none.
			await findTraceFilterOrganization(page).fill('Not An Id');
			await findTraceFilterSubmit(page).click();
			await expect(findTraceFilterProblem(page)).toHaveText(trace.filterProblem);
			await expect(findTraceFilterOrganization(page)).toHaveAttribute('aria-invalid', 'true');
			await expect(findTraceFilterOrganization(page)).toHaveAccessibleName(trace.filterLabel);
			await expect(findTraceFilterOrganization(page)).toBeFocused();
			await expectNoA11yViolations(page);
			await findTraceFilterOrganization(page).fill(organization.id);
			await findTraceFilterSubmit(page).click();

			await expect(page).toHaveURL(new RegExp(`[?&]organization=${organization.id}$`));
			await expect(findTraceRows(page)).toHaveCount(PAGE_SIZE);
			// What the person did last comes first: the bridge made, by the person who signed in, with
			// the address the SSO gave and the subject beside it, a moment ago.
			const made = findTraceRows(page).nth(0);
			expect(admin.subject).toBeDefined();
			await expect(findTraceCell(made, 'author')).toHaveText(
				new RegExp(`^${escapeRegExp(admin.email)}\\s*${escapeRegExp(admin.subject ?? '')}$`)
			);
			await expect(findTraceCell(made, 'organization')).toHaveText(organization.id);
			await expect(findTraceCell(made, 'action')).toHaveText(trace.bridgeCreation);
			await expect(findTraceCell(made, 'targets')).toContainText(trace.bridgeAdded);
			await expect(findTraceCell(made, 'targets')).toContainText(/[0-9a-f]{12}/);
			await expect(
				findTraceCell(made, 'outcome').getByText(trace.done, { exact: true })
			).toBeVisible();
			const madeAt = await findTraceCell(made, 'time').locator('time').getAttribute('datetime');
			expect(Math.abs(Date.now() - Date.parse(madeAt ?? ''))).toBeLessThan(RECENT_MS);
			// Then the first, that stopped at the homeserver's check, with the platform's reason.
			const stopped = findTraceRows(page).nth(1);
			await expect(findTraceCell(stopped, 'author')).toContainText(admin.email);
			await expect(
				findTraceCell(stopped, 'outcome').getByText(trace.failed, { exact: true })
			).toBeVisible();
			await expect(findTraceCell(stopped, 'outcome')).toContainText(trace.failedAtHomeserver);
			await expect(findTraceCell(stopped, 'outcome')).toContainText(
				'The homeserver did not answer (ECONNREFUSED)'
			);
			// Then the command line's, which the platform refused.
			const refused = findTraceRows(page).nth(2);
			await expect(findTraceCell(refused, 'author')).toHaveText(trace.commandLine);
			await expect(findTraceCell(refused, 'action')).toHaveText(trace.bridgeCreation);
			await expect(findTraceCell(refused, 'outcome')).toHaveText(trace.refusedInvalid);
			await expect(findTraceEnd(page)).toHaveCount(0);
			await expectNoA11yViolations(page);

			// A change made since, and read again on request, comes first.
			await seedChanges(request, stack, organization, 1);
			await findTraceRefresh(page).click();
			await expect(findTraceCell(findTraceRows(page).nth(0), 'author')).toHaveText(
				trace.commandLine
			);
			await expect(findTraceRows(page)).toHaveCount(PAGE_SIZE);

			// The older records come once asked for, after the ones shown, and the last says it is the last.
			await findTraceOlder(page).click();
			await expect(findTraceRows(page)).toHaveCount(PAGE_SIZE + 4);
			await expect(findTraceEnd(page)).toHaveText(trace.end);
			await expect(findTraceOlder(page)).toHaveCount(0);
			await expectNoA11yViolations(page);

			// An organization with no record has none to show, and every organization's come back.
			await findTraceFilterOrganization(page).fill('nobody-at-all');
			await findTraceFilterSubmit(page).click();
			await expect(findTraceEmpty(page)).toHaveText(trace.empty);
			await expect(findTraceRows(page)).toHaveCount(0);
			await expectNoA11yViolations(page);
			await findTraceFilterClear(page).click();
			await expect(page).not.toHaveURL(/organization=/);
			await expect(findTraceFilterOrganization(page)).toHaveValue('');
			await expect(findTraceRows(page).first()).toBeVisible();

			// An address that names no organization narrows nothing, and the field shows it refused.
			await page.goto(`${stack.consoleUrl}trace?organization=Not%20An%20Id`);
			await expect(findTraceFilterOrganization(page)).toHaveValue('Not An Id');
			await expect(findTraceFilterProblem(page)).toHaveText(trace.filterProblem);
			await expect(findTraceRows(page).first()).toBeVisible();
			await expectNoA11yViolations(page);
		});

		test('the keyboard alone filters the trace, asks for the older records, and finds the focus on the first of them', async ({
			page,
			request,
			stack
		}) => {
			const organization = await seedOrganization(request, stack, { name: 'stark' });
			await seedChanges(request, stack, organization, PAGE_SIZE + 1);
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await findNavigationLink(page, 'trace').click();
			await expect(findTraceTitle(page)).toBeVisible();

			// What is no id is refused, and the field that is wrong keeps the focus.
			await findTraceFilterOrganization(page).focus();
			await page.keyboard.type('Not An Id');
			await page.keyboard.press('Enter');
			await expect(findTraceFilterProblem(page)).toHaveText(trace.filterProblem);
			await expect(findTraceFilterOrganization(page)).toBeFocused();

			await findTraceFilterOrganization(page).fill('');
			await page.keyboard.type(organization.id);
			await page.keyboard.press('Enter');

			// Every organization's records fill a page too. The form that offers to clear the filter comes
			// with the organization's trace, so that the rows counted after it are the organization's.
			await expect(findTraceFilterClear(page)).toBeVisible();
			await expect(findTraceRows(page)).toHaveCount(PAGE_SIZE);
			await findTraceOlder(page).focus();
			await page.keyboard.press('Enter');

			await expect(findTraceRows(page)).toHaveCount(PAGE_SIZE + 1);
			await expect(findTraceRows(page).nth(PAGE_SIZE)).toBeFocused();
			await expect(findTraceEnd(page)).toBeVisible();
		});
	});
}
