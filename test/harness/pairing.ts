import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { callClientRoute, type ClientAnswer } from './client-routes.js';
import type { LogGuard } from './log-guard.js';
import type { TestMatrixUser } from './matrix-user.js';
import {
	TWAKE_CHAT_ORIGIN,
	type RunningNotificationService,
	type TeamsTokenOptions,
	type TestHomeserver
} from './notification-service.js';

export const PAIRING_PATH = '/pairings';

// The app id of the notification service's pushers (spec #188).
export const PUSHER_APP_ID = 'com.linagora.twake_teams_connect.activity';

// A pairing's id, as the logs name it.
export const PAIRING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The pusher a pairing's answer gives the tab to set.
export const pairedPusher = z.object({
	app_id: z.string(),
	pushkey: z.string(),
	data: z.object({ url: z.string() })
});

export interface PairingRequest {
	readonly teamsToken: string;
	readonly openIdToken: string;
}

// A Teams colleague's Twake Chat session, and their Teams user id.
export interface Colleague {
	readonly session: TestMatrixUser;
	readonly teamsUserId: string;
}

// Registers a Teams colleague on the homeserver: no log line may name them, by their Matrix user id
// or their Teams user id.
export async function registerColleague(
	homeserver: TestHomeserver,
	logGuard: LogGuard
): Promise<Colleague> {
	const session = await homeserver.registerUser('colleague');
	logGuard.addCanary(session.userId);
	return { session, teamsUserId: logGuard.addCanary(randomUUID()) };
}

// The two tokens the tab brings, from the service's simulator and the session's homeserver: both
// join the canaries.
export async function requestTokens(
	service: RunningNotificationService,
	session: TestMatrixUser,
	teamsToken: TeamsTokenOptions,
	logGuard: LogGuard
): Promise<PairingRequest> {
	return {
		teamsToken: logGuard.addCanary(await service.simulator.issueTeamsToken(teamsToken)),
		openIdToken: logGuard.addCanary((await session.requestOpenIdToken()).accessToken)
	};
}

// Pairs a session of the Teams user as the tab does, then sets the pusher the answer gives, and
// gives its pushkey, which joins the canaries. The Teams user is of the tenant that registers the
// Teams app, unless the test names their home tenant.
export async function pairSession(
	service: RunningNotificationService,
	session: TestMatrixUser,
	teamsUserId: string,
	logGuard: LogGuard,
	home: Pick<TeamsTokenOptions, 'tenantId'> = {}
): Promise<string> {
	const tokens = await requestTokens(service, session, { teamsUserId, ...home }, logGuard);
	const answer = await requestPairing(service, tokens);
	if (answer.status !== 201) throw new Error(`The pairing answered ${answer.status}`);
	const pusher = pairedPusher.parse(answer.body);
	logGuard.addCanary(pusher.pushkey);
	await session.setHttpPusher(pusher.app_id, pusher.pushkey, pusher.data.url);
	return pusher.pushkey;
}

// Asks the service to pair, as the tab does from the Twake Chat web client's origin unless the
// request names another, or none.
export async function requestPairing(
	service: RunningNotificationService,
	request: PairingRequest,
	origin: string | null = TWAKE_CHAT_ORIGIN
): Promise<ClientAnswer> {
	const body = JSON.stringify({
		teams_token: request.teamsToken,
		openid_token: request.openIdToken
	});
	return callClientRoute(service, PAIRING_PATH, { body, origin });
}

// Asks the service to end the pairing of the pushkey, as the tab does when its Teams colleague signs
// out.
export async function endPairing(
	service: RunningNotificationService,
	pushkey: string,
	origin: string | null = TWAKE_CHAT_ORIGIN
): Promise<ClientAnswer> {
	const body = JSON.stringify({ pushkey });
	return callClientRoute(service, PAIRING_PATH, { method: 'DELETE', body, origin });
}
