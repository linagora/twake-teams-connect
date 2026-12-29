import { randomUUID, X509Certificate } from 'node:crypto';
import { mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	inject,
	it,
	vi
} from 'vitest';

import { watchCredentialEnds } from '../src/infra/credential-ends.js';
import { makeLogger, PLATFORM_SERVICE_NAME } from '../src/infra/logger.js';
import { getKeyCanary, makeTestCertificate } from './harness/certificates.js';
import { makeConsoleClient } from './harness/console-client.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import {
	findInvalidSettings,
	listLogLines,
	SERVICE_START_WAIT,
	startNotificationServiceProcess,
	useNotificationServices
} from './harness/notification-service.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { isLive } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

const DAY_MS = 24 * 60 * 60_000;
const ENDS_SOON = 'credential ends soon, renew it';
const ENDED = 'credential ended, renew it';

// The ends of the credentials in the metrics, in Unix time, by credential.
function findCredentialEnds(metrics: string): Readonly<Record<string, number>> {
	const sample = /^teams_connect_credential_end_timestamp_seconds\{credential="(\w+)"\} (\S+)$/gm;
	return Object.fromEntries(
		[...metrics.matchAll(sample)].map(([, credential = '', value]) => [credential, Number(value)])
	);
}

async function readMetrics(url: string): Promise<string> {
	return (await fetch(`${url}/metrics`)).text();
}

// Once an app's certificate or client secret ends, Microsoft refuses every call its app makes, all at
// once: the services say so thirty days ahead (#553).
describe('the end of a credential', () => {
	describe('told once a day', () => {
		const now = new Date('2027-01-04T08:00:00Z');
		let directory = '';
		let file = '';

		beforeEach(() => {
			vi.useFakeTimers({ now });
			directory = mkdtempSync(join(tmpdir(), 'ttc-credential-ends-'));
			file = join(directory, 'log');
		});

		afterEach(() => {
			vi.useRealTimers();
			rmSync(directory, { recursive: true, force: true });
		});

		it('is a warning from thirty days before, then an error', () => {
			const readLines = () =>
				readFileSync(file, 'utf8')
					.split('\n')
					.filter((line) => line !== '')
					.map((line) => {
						const { level, credential, msg } = JSON.parse(line) as Record<string, unknown>;
						return [level, credential, msg];
					});
			watchCredentialEnds(makeLogger(PLATFORM_SERVICE_NAME, 'info', openSync(file, 'w')), [
				{ credential: 'later', endsAt: new Date(now.getTime() + 31.5 * DAY_MS) },
				{ credential: 'soon', endsAt: new Date(now.getTime() + 1.5 * DAY_MS) }
			]);
			const soon = ['warn', 'soon', ENDS_SOON];

			expect(readLines()).toEqual([soon]);
			vi.advanceTimersByTime(DAY_MS);
			expect(readLines()).toEqual([soon, soon]);
			vi.advanceTimersByTime(DAY_MS);
			expect(readLines()).toEqual([
				soon,
				soon,
				['warn', 'later', ENDS_SOON],
				['error', 'soon', ENDED]
			]);
		});
	});

	describe('of the certificates the platform holds', () => {
		const ada: FakePerson = { email: 'ada.admin@example.test', name: 'Ada Admin' };
		const olive: FakePerson = { email: 'olive.other@example.test', name: 'Olive Other' };
		const bridge = makeTestCertificate(10);
		const onboarding = makeTestCertificate(400);
		const getEnd = ({ certificatePem }: { readonly certificatePem: string }): Date =>
			new X509Certificate(certificatePem).validToDate;
		let sso: FakeSso;
		let workplace: FakeWorkplace;
		let platform: RunningPlatform;

		beforeAll(async () => {
			sso = await startFakeSso();
			workplace = await startFakeWorkplace(new Map());
			platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
				settings: {
					BRIDGE_MICROSOFT_CLIENT_SECRET: '',
					BRIDGE_MICROSOFT_CLIENT_CERTIFICATE: bridge.certificatePem,
					BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY: bridge.privateKeyPem,
					ONBOARDING_MICROSOFT_CLIENT_ID: randomUUID(),
					ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: onboarding.certificatePem,
					ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: onboarding.privateKeyPem
				},
				console: { sso, platformAdmins: [ada.email] }
			});
			for (const { privateKeyPem } of [bridge, onboarding]) {
				platform.logGuard.addCanary(getKeyCanary(privateKeyPem));
			}
		}, 300_000);

		afterAll(async () => {
			const violations = platform?.findLogViolations() ?? [];
			const failures = (await platform?.stop()) ?? [];
			await workplace?.close();
			await sso?.close();
			expect([...violations, ...failures]).toEqual([]);
		});

		it('is a metric for each, and a warning for the one to renew', async () => {
			expect(findCredentialEnds(await readMetrics(platform.internalUrl))).toEqual({
				bridge_certificate: getEnd(bridge).getTime() / 1_000,
				onboarding_certificate: getEnd(onboarding).getTime() / 1_000
			});
			expect(platform.findLogLines(ENDS_SOON)).toEqual([
				expect.objectContaining({
					level: 'warn',
					credential: 'bridge_certificate',
					endsAt: getEnd(bridge).toISOString()
				})
			]);
			expect(platform.findLogLines(ENDED)).toEqual([]);
		});

		it('is told by the console to a platform admin alone', async () => {
			const client = makeConsoleClient(platform, sso);
			const admin = await client.signIn(ada).call('GET', '/credentials');
			const outsider = await client.signIn(olive).call('GET', '/credentials');

			expect([admin.status, admin.body]).toEqual([
				200,
				{
					credentials: [
						{
							credential: 'bridge_certificate',
							endsAt: getEnd(bridge).toISOString(),
							state: 'ending'
						},
						{
							credential: 'onboarding_certificate',
							endsAt: getEnd(onboarding).toISOString(),
							state: 'valid'
						}
					]
				}
			]);
			expect([outsider.status, outsider.body]).toEqual([403, { error: 'forbidden' }]);
		});
	});

	describe("of the notification service's client secret", () => {
		const services = useNotificationServices();
		const startService = async (settings: Readonly<Record<string, string>>) => {
			const service = await services().start(settings);
			await waitUntil(() => isLive(service.httpUrl), 'the service to be live', SERVICE_START_WAIT);
			return service;
		};

		it('comes from its settings, as a metric and a line of its log', async () => {
			const service = await startService({ MICROSOFT_CLIENT_SECRET_ENDS_ON: '2026-01-31' });

			expect(findCredentialEnds(await readMetrics(service.metricsUrl))).toEqual({
				client_secret: Date.UTC(2026, 0, 31) / 1_000
			});
			await waitUntil(async () => listLogLines(service, ENDED).length > 0, 'the end to be told');
			expect(listLogLines(service, ENDED)).toEqual([
				expect.objectContaining({
					level: 'error',
					credential: 'client_secret',
					endsAt: '2026-01-31T00:00:00.000Z'
				})
			]);
		});

		it('is asked for by a service on Graph that does not have it', async () => {
			const service = await startService({ TEAMS_ADAPTER: 'graph' });
			const message = 'nothing will warn before the client secret ends';

			await waitUntil(
				async () => listLogLines(service, message).length > 0,
				'the setting to be named'
			);
			expect(listLogLines(service, message)).toEqual([
				expect.objectContaining({ level: 'warn', setting: 'MICROSOFT_CLIENT_SECRET_ENDS_ON' })
			]);
			expect(findCredentialEnds(await readMetrics(service.metricsUrl))).toEqual({});
		});

		it('is refused when it is not a day', async () => {
			const service = startNotificationServiceProcess({
				MICROSOFT_CLIENT_SECRET_ENDS_ON: '31/01/2027'
			});

			expect(await service.waitForExit()).toBe(1);
			expect(findInvalidSettings(service)).toContainEqual({
				key: 'MICROSOFT_CLIENT_SECRET_ENDS_ON',
				problem: 'Not a day such as 2027-11-29'
			});
		});
	});
});
