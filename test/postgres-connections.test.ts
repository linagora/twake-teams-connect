import postgres from 'postgres';
import { describe, expect, inject, it } from 'vitest';

// More than the hundred clients Postgres allows by default, fewer than the bridges of the files that
// run at once may hold.
const CLIENTS_AT_ONCE = 150;
const CONNECT_TIMEOUT_SECONDS = 10;

describe("the suite's Postgres", () => {
	it("lets in the connections of the bridges that the files running at once keep, past Postgres' default hundred", async () => {
		const clients = Array.from({ length: CLIENTS_AT_ONCE }, () =>
			postgres(inject('postgresAdminUrl'), { max: 1, connect_timeout: CONNECT_TIMEOUT_SECONDS })
		);

		try {
			const answers = await Promise.all(clients.map((client) => client`select 1 as answer`));

			expect(answers.map(([row]) => row?.['answer'])).toEqual(clients.map(() => 1));
		} finally {
			await Promise.all(clients.map((client) => client.end({ timeout: 1 })));
		}
	});
});
