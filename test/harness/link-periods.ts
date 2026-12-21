import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

// A link's period as the platform's own table copies it, which the statements read.
export interface CopiedLinkPeriod {
	readonly bridgeId: string;
	readonly matrixUserId: string;
	readonly startedAt: Date;
	readonly endedAt: Date | null;
}

// Writes the periods in the platform's database, as its copy of a running bridge's would, for a
// test that needs a statement and has no running bridge.
export async function saveCopiedLinkPeriods(
	platformUrl: string,
	periods: readonly CopiedLinkPeriod[]
): Promise<void> {
	const sql = postgres(platformUrl, { max: 1, onnotice: () => undefined });
	try {
		for (const period of periods) {
			await sql`
				insert into platform.link_periods
					(bridge_id, period_id, matrix_user_id, tenant_id, started_at, ended_at)
				values
					(${period.bridgeId}, ${randomUUID()}, ${period.matrixUserId}, ${randomUUID()},
					 ${period.startedAt}, ${period.endedAt})
			`;
		}
	} finally {
		await sql.end();
	}
}
