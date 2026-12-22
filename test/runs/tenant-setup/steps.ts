import { z } from 'zod';

import { RunProblem, type RunContext } from './command.js';
import { describeCall, type Call } from './microsoft.js';
import { makeRecord, type ResultRecord } from './results.js';
import type { Session } from './sessions.js';
import type { AppName, RunApp } from './settings.js';

export const sessionName = z
	.string()
	.regex(/^[a-z0-9][a-z0-9-]{0,40}$/, 'A name of lowercase letters, digits and dashes');

// An object id of Entra, in lowercase.
export const objectId = z.guid().transform((id) => id.toLowerCase());

// An id as Graph gives one: a GUID, or the opaque text of an app role assignment's id, which
// Microsoft documents as a String (appRoleAssignment resource type, updated 2025-05-23, read
// 2026-12-22) and which is not one. A chat's id or an address is none.
export const opaqueId = z.string().regex(/^[A-Za-z0-9_=-]{16,100}$/, 'Not an id');

export function requireApp(context: RunContext, name: AppName): RunApp {
	const app = context.settings.apps[name];
	if (app === null) throw new RunProblem(`The ${name} app is not set in the run's settings`);
	return app;
}

type RecordFields = Partial<Omit<ResultRecord, 'step' | 'call' | 'session' | 'tenantId'>>;

// The record of one call of a step: whose session made it, what Microsoft answered, and what the
// step read from the answer. One record for each call, so that the file shows the order they came in.
export function recordCall(
	context: RunContext,
	step: string,
	label: string | null,
	session: Session,
	call: Call<unknown>,
	fields: RecordFields = {}
): void {
	context.results.record(
		makeRecord(step, {
			call: label,
			session: session.name,
			tenantId: session.tenantId,
			...describeCall(call),
			...fields
		})
	);
}

// A value Microsoft gave, if it is one of those the run knows: any other text stays out of the file.
export function pickOne<T extends string>(
	known: readonly T[],
	value: string | undefined
): T | 'other' | null {
	if (value === undefined) return null;
	return known.find((one) => one === value) ?? 'other';
}
