import { pgSchema } from 'drizzle-orm/pg-core';

// The notification service's tables live in a Postgres schema of their own, apart from the
// bridge's, in whichever database the two share (docs/decisions.md, 2026-12-16).
export const notificationService = pgSchema('notification_service');
