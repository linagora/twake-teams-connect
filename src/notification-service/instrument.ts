import { loadSentrySettings } from '../config.js';
import { NOTIFICATION_SERVICE_NAME } from '../infra/logger.js';
import { initSentry } from '../infra/sentry.js';

// Loaded with `--import` before main.ts, so that Sentry wraps the modules the service loads.
initSentry(NOTIFICATION_SERVICE_NAME, loadSentrySettings(process.env));
