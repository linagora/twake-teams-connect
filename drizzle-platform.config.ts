import { defineConfig } from 'drizzle-kit';

// The platform's migration history, apart from the bridge's and the notification service's:
// `npm run db:generate:platform` writes its migrations.
export default defineConfig({
	dialect: 'postgresql',
	schema: ['./src/platform/schema.ts'],
	out: './drizzle-platform'
});
