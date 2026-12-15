import * as Sentry from '@sentry/astro';

const SENSITIVE_LOG_KEY = /(?:password|secret|token|auth|key|cookie|credit|ssn)/i;

Sentry.init({
  dsn: 'https://8a006f2b35c7a9d7b94273826e7f563c@o4512386585591808.ingest.us.sentry.io/4512386802515968',
  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.browserProfilingIntegration(),
    Sentry.replayIntegration(),
    Sentry.consoleLoggingIntegration({ levels: ['log', 'warn', 'error'] }),
  ],
  tracesSampleRate: 0.1,
  // Set 'tracePropagationTargets' to control for which URLs distributed tracing should be enabled
  tracePropagationTargets: ['localhost', /^https:\/\/ziaflow\.com\/api/],
  profileSessionSampleRate: 0.1,
  profileLifecycle: 'trace',
  replaysSessionSampleRate: 0.02,
  replaysOnErrorSampleRate: 1.0,
  // Enable Sentry Structured Logging
  enableLogs: true,
  beforeSendLog(log) {
    // Drop high-volume diagnostic logs in production
    if (import.meta.env?.PROD && (log.level === 'trace' || log.level === 'debug')) {
      return null;
    }
    if (log.attributes) {
      for (const attrKey of Object.keys(log.attributes)) {
        if (SENSITIVE_LOG_KEY.test(attrKey)) {
          log.attributes[attrKey] = '[REDACTED]';
        }
      }
    }
    return log;
  },
});
