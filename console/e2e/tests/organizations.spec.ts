import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { answerBridgeOfOrganization, type BridgeAnswer } from '../helpers/organizations-answers';
import { computeProposal, seedOrganization } from '../helpers/seed';
import { LOCALES, TEXTS } from '../helpers/texts';
import {
	findBridgeField,
	findBridgeFieldError,
	findCreateBridgeButton,
	findCreateBridgeCancel,
	findCreateBridgeClose,
	findCreateBridgeDialog,
	findCreateBridgeOrganization,
	findCreateBridgeDone,
	findCreateBridgeFailure,
	findCreateBridgeSubmit,
	findNavigationLink,
	findOrganizationBridge,
	findOrganizationDeployment,
	findOrganizationExits,
	findOrganizationLinks,
	findOrganizationRow,
	findOrganizationsRefresh,
	findOrganizationsTitle
} from '../pages/console';
import { signInAs } from '../pages/sso';

for (const locale of LOCALES) {
	const texts = TEXTS[locale];
	const { organizations } = texts;

	test.describe(`in ${locale}`, () => {
		test.use({ locale: texts.tag });

		test('a platform admin sees the organizations the control plane deploys, with their deployment and their bridge', async ({
			page,
			request,
			stack
		}) => {
			const deployed = await seedOrganization(request, stack, { name: 'acme' });
			const verifying = await seedOrganization(request, stack, {
				name: 'globex',
				status: 'verifying'
			});
			const broken = await seedOrganization(request, stack, {
				name: 'hooli',
				status: 'failed',
				bridge: 'failed registration'
			});
			const waiting = await seedOrganization(request, stack, {
				name: 'initech',
				bridge: 'waiting'
			});
			const suspended = await seedOrganization(request, stack, {
				name: 'soylent',
				suspended: true
			});

			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await findNavigationLink(page, 'organizations').click();

			await expect(findOrganizationsTitle(page)).toHaveText(organizations.title);
			await expect(page).toHaveTitle(organizations.windowTitle);
			await expect(findNavigationLink(page, 'organizations')).toHaveAttribute(
				'aria-current',
				'page'
			);
			await expect(findOrganizationRow(page, deployed.id)).toContainText(deployed.domain);
			await expect(findOrganizationDeployment(page, deployed.id)).toContainText(
				organizations.deployment.succeeded
			);
			await expect(findOrganizationBridge(page, deployed.id)).toContainText(
				organizations.bridge.none
			);
			await expect(findCreateBridgeButton(page, deployed.id)).toHaveText(
				organizations.createButton
			);
			await expect(findOrganizationDeployment(page, verifying.id)).toContainText(
				organizations.deployment.verifying
			);
			await expect(findOrganizationDeployment(page, suspended.id)).toContainText(
				organizations.deployment.suspended
			);
			// A bridge that waits for its home tenant has nothing to create, and says what it waits for:
			// it has no process, so that it has exited no time in a row, and no link, which the page says
			// and does not leave unknown.
			await expect(findOrganizationBridge(page, waiting.id)).toContainText(
				organizations.bridge.waiting
			);
			await expect(findCreateBridgeButton(page, waiting.id)).toHaveCount(0);
			await expect(findOrganizationExits(page, waiting.id)).toHaveText('0');
			await expect(findOrganizationLinks(page, waiting.id)).toHaveText(organizations.noLink);
			await expect(findOrganizationExits(page, deployed.id)).toHaveText('');
			await expect(findOrganizationLinks(page, deployed.id)).toHaveText('');
			// A creation that stopped at a step shows the step, and can be asked again.
			await expect(findOrganizationDeployment(page, broken.id)).toContainText(
				organizations.deployment.failed
			);
			await expect(findOrganizationBridge(page, broken.id)).toContainText(
				organizations.bridge.creating
			);
			await expect(findOrganizationBridge(page, broken.id)).toContainText(
				organizations.bridge.failedAtRegistration
			);
			// It never started either, so that it holds no link.
			await expect(findOrganizationLinks(page, broken.id)).toHaveText(organizations.noLink);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				await page.evaluate(() => window.innerWidth)
			);
			await expectNoA11yViolations(page);

			// An organization the control plane deploys since the list was read shows once it is read again.
			const late = await seedOrganization(request, stack, { name: 'umbrella' });
			await expect(findOrganizationRow(page, late.id)).toHaveCount(0);
			await expect(findOrganizationsRefresh(page)).toHaveText(organizations.refresh);
			await findOrganizationsRefresh(page).click();
			await expect(findOrganizationRow(page, late.id)).toContainText(late.domain);
		});

		test('a platform admin reads the links of a bridge as a count, as none while it is not running, and as unknown where its process does not answer', async ({
			page,
			request,
			stack
		}) => {
			// The stack has no bridge that runs and does not answer, so that the journey tells the page what
			// the platform answers of the bridge of an organization it made, whatever that bridge is.
			const organization = await seedOrganization(request, stack, {
				name: 'cyberdyne',
				bridge: 'waiting'
			});
			const answerBridge = await answerBridgeOfOrganization(page, organization.id);
			// Each read says something other than the one before it, so that the cell cannot pass for the
			// answer that the page has not shown yet.
			const reads: readonly { readonly answer: BridgeAnswer; readonly says: string }[] = [
				{ answer: { state: 'running', links: 7 }, says: '7' },
				// A bridge that ran, and whose process does not answer, has links the platform cannot tell.
				{ answer: { state: 'running', links: null }, says: organizations.unknown },
				// A bridge whose creation has not ended is not running: it has no process to answer and no
				// link to count.
				{ answer: { state: 'creating', links: null }, says: organizations.noLink },
				{ answer: { state: 'failing', links: null }, says: organizations.unknown },
				// A bridge that waits for its home tenant never had one, or lost it, which ended every link
				// before the bridge stopped.
				{
					answer: { state: 'waiting for its home tenant', links: null },
					says: organizations.noLink
				},
				{ answer: { state: 'deleting', links: null }, says: organizations.unknown },
				// A count that the platform gives is the one that shows, in whatever state the bridge is.
				{ answer: { state: 'creating', links: 2 }, says: '2' },
				// A state that the console does not word may be one that the platform runs a bridge in.
				{ answer: { state: 'resting', links: null }, says: organizations.unknown }
			];
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await findNavigationLink(page, 'organizations').click();
			await expect(findOrganizationRow(page, organization.id)).toBeVisible();

			for (const { answer, says } of reads) {
				answerBridge(answer);
				await findOrganizationsRefresh(page).click();
				await expect(
					findOrganizationLinks(page, organization.id),
					`the links of a bridge that is ${answer.state}, which the platform tells as ${String(answer.links)}`
				).toHaveText(says);
			}
			await expectNoA11yViolations(page);
		});

		test('a platform admin creates the bridge of an organization from the values the console proposes, which they correct', async ({
			page,
			request,
			stack
		}) => {
			const organization = await seedOrganization(request, stack, { name: 'umbrella' });
			const proposal = computeProposal(stack, organization);
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await findNavigationLink(page, 'organizations').click();

			await findCreateBridgeButton(page, organization.id).click();

			const dialog = findCreateBridgeDialog(page);
			await expect(dialog).toBeVisible();
			await expect(dialog).toHaveAccessibleName(organizations.dialogTitle);
			await expect(findCreateBridgeOrganization(page)).toHaveText(organization.domain);
			await expect(findBridgeField(page, 'server-name')).toHaveAccessibleName(
				organizations.serverNameLabel
			);
			await expect(findBridgeField(page, 'server-name')).toHaveValue(proposal.serverName);
			await expect(findBridgeField(page, 'homeserver-url')).toHaveAccessibleName(
				organizations.homeserverUrlLabel
			);
			await expect(findBridgeField(page, 'homeserver-url')).toHaveValue(proposal.homeserverUrl);
			await expect(findBridgeField(page, 'twake-chat-url')).toHaveAccessibleName(
				organizations.twakeChatUrlLabel
			);
			await expect(findBridgeField(page, 'twake-chat-url')).toHaveValue(proposal.twakeChatUrl);
			await expectNoA11yViolations(page);

			// An address that is none is refused where it is typed, before anything is asked.
			await findBridgeField(page, 'homeserver-url').fill('chat.example.org');
			await findCreateBridgeSubmit(page).click();
			await expect(findBridgeFieldError(page, 'homeserver-url')).toHaveText(
				organizations.invalidAddress
			);
			await expect(findBridgeField(page, 'homeserver-url')).toHaveAttribute('aria-invalid', 'true');
			await expectNoA11yViolations(page);

			// A homeserver that does not answer stops the creation, with its reason.
			await findBridgeField(page, 'homeserver-url').fill(
				stack.organizations.unreachableHomeserverUrl
			);
			await findCreateBridgeSubmit(page).click();
			await expect(findCreateBridgeFailure(page)).toContainText(organizations.homeserverStep);
			await expect(findCreateBridgeFailure(page)).toContainText(
				'The homeserver did not answer (ECONNREFUSED)'
			);
			await expect(findCreateBridgeSubmit(page)).toHaveText(organizations.submit);
			await expect(findCreateBridgeDone(page)).toHaveCount(0);
			await expectNoA11yViolations(page);

			// Corrected, the creation ends: the bridge waits for its home tenant.
			await findBridgeField(page, 'homeserver-url').fill(proposal.homeserverUrl);
			await findCreateBridgeSubmit(page).click();
			await expect(findCreateBridgeDone(page)).toHaveText(organizations.created);
			await expect(findCreateBridgeFailure(page)).toHaveCount(0);
			await expectNoA11yViolations(page);
			await expect(findCreateBridgeClose(page)).toHaveText(organizations.close);
			await findCreateBridgeClose(page).click();

			await expect(dialog).toBeHidden();
			await expect(findOrganizationBridge(page, organization.id)).toContainText(
				organizations.bridge.waiting
			);
			await expect(findCreateBridgeButton(page, organization.id)).toHaveCount(0);
			await expectNoA11yViolations(page);
		});

		test('the keyboard alone opens the form, leaves it, and gets back to where it was', async ({
			page,
			request,
			stack
		}) => {
			const organization = await seedOrganization(request, stack, { name: 'vandelay' });
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await findNavigationLink(page, 'organizations').click();
			await expect(findOrganizationsTitle(page)).toBeVisible();

			await findCreateBridgeButton(page, organization.id).focus();
			await page.keyboard.press('Enter');

			await expect(findBridgeField(page, 'server-name')).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(findCreateBridgeDialog(page)).toBeHidden();
			await expect(findCreateBridgeButton(page, organization.id)).toBeFocused();

			await page.keyboard.press('Enter');
			await expect(findCreateBridgeCancel(page)).toHaveText(organizations.cancel);
			await findCreateBridgeCancel(page).click();
			await expect(findCreateBridgeDialog(page)).toBeHidden();
			await expect(findCreateBridgeButton(page, organization.id)).toBeFocused();
		});
	});
}
