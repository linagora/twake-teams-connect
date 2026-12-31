import { connectDatabase } from '../../src/infra/db.js';

// Connects as a service does, through the repository's own `connectDatabase`, to the database that
// DATABASE_URL names, and prints a line of JSON: whether it got through and whether TLS carried the
// connection, or the code of the error that stopped it, which names why a certificate was refused.
// A test runs it as a process of its own, since Node reads NODE_EXTRA_CA_CERTS once, as it starts.
const database = connectDatabase(process.env['DATABASE_URL'] ?? '');
try {
	const [row] = await database.sql<{ encrypted: boolean | null }[]>`
		select ssl as encrypted from pg_stat_ssl where pid = pg_backend_pid()`;
	process.stdout.write(
		`${JSON.stringify({ connected: true, encrypted: row?.encrypted === true })}\n`
	);
} catch (error: unknown) {
	const code = error instanceof Error && 'code' in error ? error.code : null;
	process.stdout.write(
		`${JSON.stringify({ connected: false, code: typeof code === 'string' ? code : null })}\n`
	);
} finally {
	await database.close();
}
