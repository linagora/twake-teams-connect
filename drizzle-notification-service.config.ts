import { defineConfig } from 'drizzle-kit';

// The notification service's migration history, apart from the bridge's (docs/decisions.md,
// 2026-12-16): `npm run db:generate:notification-service` writes its migrations.
export default defineConfig({
	dialect: 'postgresql',
	schema: [
		'./src/notification-service/schema.ts',
		'./src/notification-service/modules/*/schema.ts'
	],
	out: './drizzle-notification-service'
});
