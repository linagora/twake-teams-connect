import { appendFileSync, readFileSync } from 'node:fs';
import { z } from 'zod';

// A fact a step records: a name, a number, a flag or a list of names, never a text Microsoft wrote
// that may hold an address or a display name.
export type Fact = string | number | boolean | null | readonly (string | number | boolean)[];

// One line of the results file, which holds what the run needs for its notes and never a token, a
// code, a secret, an address, a display name or a message of Microsoft's: ids, statuses, Microsoft's
// error codes, the permissions a token answer names.
export interface ResultRecord {
	// The command, and the call of that command the record is for, if it makes several.
	readonly step: string;
	readonly call: string | null;
	readonly session: string | null;
	readonly tenantId: string | null;
	readonly ok: boolean;
	// The HTTP status of the call, or null where Microsoft sent none.
	readonly status: number | null;
	readonly errorCode: string | null;
	// The numbers of the AADSTS codes of a refusal at a sign-in endpoint.
	readonly errorCodes: readonly number[];
	readonly requestId: string | null;
	readonly location: string | null;
	// Why a call has no answer to read: Microsoft did not answer, the answer was not what the step
	// expects, the wait for the maintainer ran out or was ended.
	readonly failure: string | null;
	readonly ids: Readonly<Record<string, string | readonly string[]>>;
	readonly facts: Readonly<Record<string, Fact>>;
	// What the record shows the run created or removed in a tenant, for the cleanup.
	readonly created?: readonly Listed[];
	readonly deleted?: readonly Listed[];
}

export const LISTED_KINDS = ['guest', 'team', 'servicePrincipal', 'assignment', 'grant'] as const;
export type ListedKind = (typeof LISTED_KINDS)[number];

export interface Listed {
	readonly kind: ListedKind;
	readonly id: string;
	// The service principal an assignment belongs to.
	readonly parent?: string;
}

// What the run prints on its standard output, one JSON object a line: each tells its type.
export type Printed = { readonly type: string } & Readonly<Record<string, unknown>>;

export interface Results {
	// Appends the record to the results file, with its time, and prints it.
	record(record: ResultRecord): void;
	say(line: Printed): void;
}

export function makeResults(resultsFile: string): Results {
	const say = (line: Printed): void => {
		process.stdout.write(`${JSON.stringify(line)}\n`);
	};
	return {
		say,
		record: (record) => {
			const line = { at: new Date().toISOString(), ...record };
			// The file is the maintainer's alone, and the agent's.
			appendFileSync(resultsFile, `${JSON.stringify(line)}\n`, { mode: 0o600 });
			say({ type: 'result', ...line });
		}
	};
}

export function makeRecord(
	step: string,
	fields: Partial<Omit<ResultRecord, 'step'>> = {}
): ResultRecord {
	return {
		step,
		call: null,
		session: null,
		tenantId: null,
		ok: true,
		status: null,
		errorCode: null,
		errorCodes: [],
		requestId: null,
		location: null,
		failure: null,
		ids: {},
		facts: {},
		...fields
	};
}

// The part of a line of the results file that tells what the run made and removed.
const listedSchema = z.object({
	kind: z.enum(LISTED_KINDS),
	id: z.string(),
	parent: z.string().optional()
});
const lineSchema = z.looseObject({
	tenantId: z.string().nullable(),
	created: z.array(listedSchema).optional(),
	deleted: z.array(listedSchema).optional()
});

export interface CreatedItem extends Listed {
	readonly tenantId: string | null;
}

// What the results file says the run made, less what it says the run removed.
export function readCreated(resultsFile: string): CreatedItem[] {
	const items = new Map<string, CreatedItem>();
	for (const text of readFileSync(resultsFile, 'utf8').split('\n')) {
		if (text === '') continue;
		const line = lineSchema.parse(JSON.parse(text));
		for (const item of line.created ?? []) {
			items.set(`${item.kind}:${item.id}`, { ...item, tenantId: line.tenantId });
		}
		for (const item of line.deleted ?? []) items.delete(`${item.kind}:${item.id}`);
	}
	return [...items.values()];
}
