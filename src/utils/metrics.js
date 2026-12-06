const crypto = require('node:crypto');
const client = require('prom-client');
const logger = require('./logger');

const register = new client.Registry();
client.collectDefaultMetrics({ register, prefix: 'quickmark_' });

const httpRequests = new client.Counter({
  name: 'quickmark_http_requests_total',
  help: 'Total HTTP requests handled by QuickMark',
  labelNames: ['method', 'route', 'status'],
  registers: [register]
});

const httpDuration = new client.Histogram({
  name: 'quickmark_http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  registers: [register]
});

let dbMetricsReady = false;

function initDbMetrics(getPrisma) {
  if (dbMetricsReady || typeof getPrisma !== 'function') return;
  dbMetricsReady = true;

  new client.Gauge({
    name: 'quickmark_notes_total',
    help: 'Number of notes across all users',
    registers: [register],
    async collect() {
      const prisma = getPrisma();
      if (!prisma) return;
      try {
        this.set(await prisma.note.count());
      } catch {
        // 指标抓取不能因为数据库抖动而失败
      }
    }
  });

  new client.Gauge({
    name: 'quickmark_users_total',
    help: 'Number of registered users',
    registers: [register],
    async collect() {
      const prisma = getPrisma();
      if (!prisma) return;
      try {
        this.set(await prisma.user.count());
      } catch {
        // 同上, 抓取失败时保留上一次的值
      }
    }
  });
}

function routeLabel(req) {
  const base = req.baseUrl || '';
  const matched = req.route && typeof req.route.path === 'string' ? req.route.path : '';
  const raw = matched ? base + matched : (req.path || req.originalUrl || '/');
  return raw
    .split('?')[0]
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/\/+$/, '')
    .slice(0, 100) || '/';
}

function observeRequest(req, res, durationMs) {
  if (req.path === '/metrics') return;
  const labels = {
    method: req.method || 'GET',
    route: routeLabel(req),
    status: String(res.statusCode)
  };
  httpRequests.inc(labels);
  httpDuration.observe(labels, durationMs / 1000);
}

async function metricsText() {
  return register.metrics();
}

function isMetricsAllowed(req) {
  const token = process.env.METRICS_TOKEN;
  if (token) {
    const actual = Buffer.from(req.get('authorization') || '');
    const expected = Buffer.from('Bearer ' + token);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }
  const remote = req.socket.remoteAddress || '';
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote);
}

function createMetricsHandler() {
  return async function metricsHandler(req, res) {
    if (!isMetricsAllowed(req)) {
      return res.status(401).type('text/plain').send('Unauthorized');
    }
    try {
      res.set('Content-Type', register.contentType).send(await metricsText());
    } catch (err) {
      logger.error('[metrics] 生成失败:', err);
      res.status(500).type('text/plain').send('metrics unavailable');
    }
  };
}

module.exports = {
  register,
  contentType: register.contentType,
  initDbMetrics,
  routeLabel,
  observeRequest,
  metricsText,
  createMetricsHandler
};
