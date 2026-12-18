import { loadSentrySettings } from '../config.js';
import { PLATFORM_SERVICE_NAME } from '../infra/logger.js';
import { initSentry } from '../infra/sentry.js';

// Loaded with `--import` before main.ts, so that Sentry wraps the modules the platform loads.
initSentry(PLATFORM_SERVICE_NAME, loadSentrySettings(process.env));
