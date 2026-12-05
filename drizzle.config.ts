import { defineConfig } from 'drizzle-kit';

export default defineConfig({
	dialect: 'postgresql',
	schema: ['./src/homeserver/schema.ts', './src/modules/*/schema.ts'],
	out: './drizzle'
});
