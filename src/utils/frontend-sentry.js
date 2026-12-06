import * as Sentry from '@sentry/vue';

const SENSITIVE_KEY = /password|passwd|pwd|token|secret|cookie|authorization|verification|content|note|title|email|phone|username/i;
const MAX_STRING = 300;
const ALLOWED_BREADCRUMBS = new Set(['navigation', 'history', 'http', 'fetch', 'xhr']);

let enabled = false;

function baseOrigin() {
  if (typeof window !== 'undefined' && /^https?:$/.test(window.location?.protocol || '')) {
    return window.location.origin;
  }
  return 'http://localhost';
}

function safeUrl(raw) {
  if (typeof raw !== 'string') return raw;
  try {
    const url = new URL(raw, baseOrigin());
    return url.origin + url.pathname;
  } catch {
    return '[Filtered URL]';
  }
}

function scrubString(value) {
  const redacted = value
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[Filtered Token]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [Filtered]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[Filtered Email]')
    .replace(/(password|token|secret|cookie)\s*(?::|=|is\s+)?\s*\S+/gi, '$1=[Filtered]');
  return redacted.length > MAX_STRING ? redacted.slice(0, MAX_STRING) + '…' : redacted;
}

function scrub(value, depth = 0) {
  if (value == null) return value;
  if (depth > 4) return '[Truncated]';
  if (Array.isArray(value)) return value.slice(0, 20).map(item => scrub(item, depth + 1));
  if (typeof value === 'object') {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = SENSITIVE_KEY.test(key) ? '[Filtered]' : scrub(item, depth + 1);
    }
    return result;
  }
  return typeof value === 'string' ? scrubString(value) : value;
}

function scrubBreadcrumb(breadcrumb) {
  if (!ALLOWED_BREADCRUMBS.has(breadcrumb.category)) return null;
  if (breadcrumb.data) {
    if (breadcrumb.data.url) breadcrumb.data.url = safeUrl(breadcrumb.data.url);
    breadcrumb.data = scrub(breadcrumb.data);
  }
  if (breadcrumb.message) breadcrumb.message = scrub(breadcrumb.message);
  return breadcrumb;
}

export function beforeSendFrontend(event) {
  if (!event || typeof event !== 'object') return event;

  if (event.request) {
    event.request.url = safeUrl(event.request.url);
    if (event.request.headers) event.request.headers = scrub(event.request.headers);
    if (event.request.data) event.request.data = '[Filtered]';
  }
  if (event.transaction) event.transaction = safeUrl(event.transaction);
  if (event.message) event.message = scrub(event.message);

  for (const value of event.exception?.values || []) {
    if (value.value) value.value = scrub(value.value);
    for (const frame of value.stacktrace?.frames || []) {
      if (frame.vars) frame.vars = scrub(frame.vars);
    }
  }
  for (const section of ['extra', 'contexts', 'tags', 'user']) {
    if (event[section]) event[section] = scrub(event[section]);
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.filter(Boolean).map(scrubBreadcrumb).filter(Boolean);
  }
  return event;
}

export function initFrontendSentry(app) {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn || !app) return false;

  const rate = Number(import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE ?? 0);
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'unknown';

  try {
    Sentry.init({
      app,
      dsn,
      environment: import.meta.env.VITE_SENTRY_ENV || import.meta.env.MODE || 'development',
      release: version,
      sendDefaultPii: false,
      tracesSampleRate: Number.isFinite(rate) && rate >= 0 ? rate : 0,
      integrations: [Sentry.browserTracingIntegration()],
      beforeSend: beforeSendFrontend,
      beforeSendTransaction: beforeSendFrontend,
      beforeBreadcrumb: scrubBreadcrumb
    });
    enabled = true;
  } catch {
    enabled = false;
  }
  return enabled;
}

export function isFrontendSentryEnabled() {
  return enabled;
}
