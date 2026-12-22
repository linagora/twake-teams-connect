import postgres from 'postgres';

// What the platform's trace keeps of who made a change, in its own columns: a test seeds an author
// that no interface of the platform writes yet, or one that an earlier build wrote.
export interface SeededAuthor {
	readonly kind: 'command-line' | 'person';
	readonly application: 'command-line' | 'console' | 'dashboard' | 'twake-pro' | null;
	readonly role: 'platform-admin' | 'organization-admin' | null;
	readonly subject: string | null;
	readonly email: string | null;
}

export interface SeededTarget {
	readonly kind: 'bridge' | 'tenant' | 'matrix-user' | 'connection';
	readonly id: string;
	readonly change: 'added' | 'changed' | 'removed' | null;
}

export interface SeededTraceRecord {
	// The id the record takes, for a sample that names it: the database gives the next one without.
	readonly id?: number;
	readonly at: Date;
	readonly author: SeededAuthor;
	readonly organizationId: string | null;
	readonly action: string;
	readonly targets?: readonly SeededTarget[];
	readonly outcome: string;
	readonly step?: string;
	readonly reason?: string;
}

// The authors of each application, as the trace writes them.
export const COMMAND_LINE_AUTHOR: SeededAuthor = {
	kind: 'command-line',
	application: 'command-line',
	role: null,
	subject: null,
	email: null
};

export function makeConsoleAuthor(
	email: string,
	role: 'platform-admin' | 'organization-admin'
): SeededAuthor {
	return { kind: 'person', application: 'console', role, subject: `subject-of-${email}`, email };
}

export function makeApplicationAuthor(
	application: 'dashboard' | 'twake-pro',
	email: string,
	role: 'platform-admin' | 'organization-admin'
): SeededAuthor {
	return { kind: 'person', application, role, subject: null, email };
}

// A person that an earlier build recorded: with a subject, and neither the application nor the role.
export function makeEarlierPersonAuthor(email: string): SeededAuthor {
	return {
		kind: 'person',
		application: null,
		role: null,
		subject: `subject-of-${email}`,
		email
	};
}

export const DAY_MS = 86_400_000;

// The instant that many days before now.
export function daysAgo(days: number): Date {
	return new Date(Date.now() - days * DAY_MS);
}

// Writes the records in the order given, and tells the id of each, in the same order. A record with
// an id is written as it is, which the database refuses its identity column unless told to; the
// sequence then goes on past the highest id, so that the platform's own records follow.
export async function saveTraceRecords(
	platformUrl: string,
	records: readonly SeededTraceRecord[]
): Promise<number[]> {
	const sql = postgres(platformUrl, { max: 1, onnotice: () => undefined });
	try {
		const ids: number[] = [];
		for (const record of records) {
			const { author } = record;
			const targets = JSON.stringify(record.targets ?? []);
			const columns = sql`
				author_kind, author_application, author_role, author_subject, author_email,
				organization_id, action, targets, outcome, step, reason, at`;
			const values = sql`
				${author.kind}, ${author.application}, ${author.role}, ${author.subject}, ${author.email},
				${record.organizationId}, ${record.action}, ${targets}::jsonb, ${record.outcome},
				${record.step ?? null}, ${record.reason ?? null}, ${record.at}`;
			const [saved] =
				record.id === undefined
					? await sql<{ id: number }[]>`
						insert into platform.trace (${columns}) values (${values}) returning id::int as id`
					: await sql<{ id: number }[]>`
						insert into platform.trace (id, ${columns}) overriding system value
						values (${record.id}, ${values}) returning id::int as id`;
			if (saved === undefined) throw new Error('The record was not saved');
			ids.push(saved.id);
		}
		await sql`
			select setval(
				pg_get_serial_sequence('platform.trace', 'id'),
				greatest(
					(select max(id) from platform.trace),
					(select coalesce(last_value, 0) from pg_sequences
					 where schemaname = 'platform' and sequencename = 'trace_id_seq')
				)
			)
		`;
		return ids;
	} finally {
		await sql.end();
	}
}

// Empties the trace, so that a world starts from the records it writes: the creation of a bridge
// records itself.
export async function clearTrace(platformUrl: string): Promise<void> {
	const sql = postgres(platformUrl, { max: 1, onnotice: () => undefined });
	try {
		await sql`delete from platform.trace`;
	} finally {
		await sql.end();
	}
}

// Whether each of the records is still in the trace, by id.
export async function fetchTraceIds(platformUrl: string): Promise<number[]> {
	const sql = postgres(platformUrl, { max: 1, onnotice: () => undefined });
	try {
		const rows = await sql<{ id: number }[]>`select id::int as id from platform.trace order by id`;
		return rows.map(({ id }) => id);
	} finally {
		await sql.end();
	}
}
