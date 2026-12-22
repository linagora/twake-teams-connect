import { pino } from 'pino';
import { z } from 'zod';

import {
	fetchGraph,
	fetchGraphItems,
	fetchTokenAnswer,
	type GraphRequest,
	type MicrosoftDeps,
	type ObservedAnswer
} from '../../../src/product/graph/client.js';
import type { CallFailure, CallResult } from '../../../src/product/graph/protocol.js';
import { keepLocation } from './scrub.js';
import type { Session } from './sessions.js';
import type { AppName, RunApp, RunSettings } from './settings.js';

// A call and what Microsoft's answer showed besides its body: the status, the request id and where
// a created resource is.
export interface Call<T> {
	readonly result: CallResult<T>;
	readonly answer: ObservedAnswer | null;
}

export interface MicrosoftCalls {
	// The token endpoint's answer to a code the app's sign-in got, at the same authority.
	redeem<S extends z.ZodType>(
		app: RunApp,
		tenant: string,
		scopes: readonly string[],
		grant: Readonly<Record<string, string>>,
		schema: S
	): Promise<Call<z.output<S>>>;
	graph<S extends z.ZodType>(
		session: Session,
		request: GraphRequest,
		schema: S
	): Promise<Call<z.output<S>>>;
	graphItems<S extends z.ZodType>(
		session: Session,
		request: GraphRequest,
		itemSchema: S
	): Promise<Call<readonly z.output<S>[]>>;
}

// The platform's own client does the calls, as the bridge and the platform do them, so that the run
// shows what they will meet. Its logs carry ids and statuses only, and go to the error output.
export function makeMicrosoftCalls(settings: RunSettings): MicrosoftCalls {
	const logger = pino(
		{
			level: 'warn',
			base: { service: 'tenant-setup-run' },
			timestamp: pino.stdTimeFunctions.isoTime
		},
		pino.destination({ dest: 2, sync: true })
	);
	let last: ObservedAnswer | null = null;
	const depsOf = (app: RunApp): MicrosoftDeps => ({
		client: app.client,
		logger,
		authorityUrl: settings.authorityUrl,
		graphUrl: settings.graphUrl,
		observeAnswer: (answer) => {
			last = answer;
		}
	});
	const appOf = (name: AppName): RunApp => {
		const app = settings.apps[name];
		if (app === null) throw new Error(`The ${name} app is not set`);
		return app;
	};
	// Commands run one at a time, so the answer observed after a call is that call's.
	const observe = async <T>(work: () => Promise<CallResult<T>>): Promise<Call<T>> => {
		last = null;
		const result = await work();
		return { result, answer: last };
	};
	return {
		redeem: (app, tenant, scopes, grant, schema) =>
			observe(() => fetchTokenAnswer(depsOf(app), 'tenantSetupRun', tenant, scopes, grant, schema)),
		graph: (session, request, schema) =>
			observe(() =>
				fetchGraph(
					depsOf(appOf(session.app)),
					'tenantSetupRun',
					session.accessToken,
					request,
					schema
				)
			),
		graphItems: (session, request, itemSchema) =>
			observe(() =>
				fetchGraphItems(
					depsOf(appOf(session.app)),
					'tenantSetupRun',
					session.accessToken,
					request,
					itemSchema
				)
			)
	};
}

// What a call's answer adds to a record: the status Microsoft answered, the id of the request, where
// a resource is, and why there is nothing to read when Microsoft gave none.
export interface CallFields {
	readonly ok: boolean;
	readonly status: number | null;
	readonly errorCode: string | null;
	readonly errorCodes: readonly number[];
	readonly requestId: string | null;
	readonly location: string | null;
	readonly failure: string | null;
}

export function describeCall(call: Call<unknown>): CallFields {
	const { result, answer } = call;
	const failure: CallFailure | null = result.ok ? null : result.failure;
	return {
		ok: result.ok,
		status: answer?.status ?? null,
		errorCode: failure?.kind === 'answered' ? failure.code : null,
		errorCodes: failure?.kind === 'answered' ? failure.errorCodes : [],
		requestId: answer?.requestId ?? null,
		location: keepLocation(answer?.location ?? null),
		failure: failure === null || failure.kind === 'answered' ? null : failure.kind
	};
}
