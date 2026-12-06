import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import { createMetricsHandler, initDbMetrics, metricsText, observeRequest, register, routeLabel } from '../metrics';

let prismaStub = null;
initDbMetrics(() => prismaStub);

describe('Prometheus metrics', () => {
  beforeEach(() => {
    register.resetMetrics();
    prismaStub = null;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('把路由归一化为低基数标签', () => {
    expect(routeLabel({ baseUrl: '/api', route: { path: '/notes/:id' }, path: '/api/notes/12' }))
      .toBe('/api/notes/:id');
    expect(routeLabel({ path: '/api/notes/999' })).toBe('/api/notes/:id');
    expect(routeLabel({ path: '/a/' + 'x'.repeat(200) }).length).toBeLessThanOrEqual(100);
  });

  it('统计请求数和耗时', async () => {
    observeRequest(
      { method: 'GET', path: '/api/notes/7', baseUrl: '', route: undefined },
      { statusCode: 200 },
      120
    );
    const text = await metricsText();
    expect(text).toContain('# TYPE quickmark_http_requests_total counter');
    expect(text).toContain('route="/api/notes/:id"');
    expect(text).toContain('# TYPE quickmark_http_request_duration_seconds histogram');
    expect(text).toContain('quickmark_http_request_duration_seconds_bucket');
  });

  it('抓取 /metrics 自身不污染统计', async () => {
    observeRequest({ method: 'GET', path: '/metrics' }, { statusCode: 200 }, 1);
    const text = await metricsText();
    expect(text).not.toContain('route="/metrics"');
  });

  it('带默认进程指标与数据库计数', async () => {
    prismaStub = {
      note: { count: async () => 12 },
      user: { count: async () => 3 }
    };
    const text = await metricsText();
    expect(text).toContain('quickmark_process_cpu_user_seconds_total');
    expect(text).toContain('quickmark_nodejs_eventloop_lag_seconds');
    expect(text).toContain('quickmark_notes_total 12');
    expect(text).toContain('quickmark_users_total 3');
  });

  it('未配 token 时只允许本机抓取', async () => {
    vi.stubEnv('METRICS_TOKEN', '');
    const { status, body } = await requestMetrics({});
    expect(status).toBe(200);
    expect(body).toContain('quickmark_http_requests_total');
  });

  it('配了 token 后必须带 Bearer 才能抓取', async () => {
    vi.stubEnv('METRICS_TOKEN', 'top-secret');
    expect((await requestMetrics({})).status).toBe(401);
    expect((await requestMetrics({ authorization: 'Bearer wrong' })).status).toBe(401);
    const ok = await requestMetrics({ authorization: 'Bearer top-secret' });
    expect(ok.status).toBe(200);
    expect(ok.body).toContain('quickmark_notes_total');
  });
});

function requestMetrics(headers) {
  const app = express();
  app.get('/metrics', createMetricsHandler());
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      http.get({ host: '127.0.0.1', port, path: '/metrics', headers }, res => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => {
          server.close(() => resolve({ status: res.statusCode, body }));
        });
      }).on('error', err => {
        server.close(() => reject(err));
      });
    });
  });
}
