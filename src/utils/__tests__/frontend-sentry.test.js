import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const initMock = vi.hoisted(() => vi.fn());

vi.mock('@sentry/vue', () => ({
  init: initMock,
  browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' }))
}));

import { beforeSendFrontend, initFrontendSentry, isFrontendSentryEnabled } from '../frontend-sentry';

describe('frontend Sentry', () => {
  beforeEach(() => {
    initMock.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('没有 DSN 时不初始化', () => {
    vi.stubEnv('VITE_SENTRY_DSN', '');
    expect(initFrontendSentry({ config: {} })).toBe(false);
    expect(initMock).not.toHaveBeenCalled();
    expect(isFrontendSentryEnabled()).toBe(false);
  });

  it('配置 DSN 后在挂载前初始化', () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://key@o0.ingest.sentry.io/0');
    const app = { config: {} };
    expect(initFrontendSentry(app)).toBe(true);
    expect(initMock).toHaveBeenCalledTimes(1);

    const options = initMock.mock.calls[0][0];
    expect(options.app).toBe(app);
    expect(options.dsn).toBe('https://key@o0.ingest.sentry.io/0');
    expect(options.sendDefaultPii).toBe(false);
    expect(options.tracesSampleRate).toBe(0);
    expect(typeof options.release).toBe('string');
    expect(options.beforeSend).toBe(beforeSendFrontend);
    expect(options.beforeSendTransaction).toBe(beforeSendFrontend);
  });

  it('初始化失败时降级为无上报', () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://key@o0.ingest.sentry.io/0');
    initMock.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(initFrontendSentry({ config: {} })).toBe(false);
    expect(isFrontendSentryEnabled()).toBe(false);
  });

  it('上报前过滤 URL 查询串、请求头和笔记正文', () => {
    const event = {
      request: {
        url: 'https://quickmark.example/api/notes/1?title=私密笔记',
        headers: { Cookie: 'qm_access=abc', Authorization: 'Bearer secret' },
        data: { content: '这是笔记正文' }
      },
      transaction: '/note/2?content=私密',
      message: '用户 a@b.com 的 token=abc.def.ghi',
      extra: { noteContent: '正文', password: '123456', safeField: 'ok' },
      user: { email: 'a@b.com' },
      breadcrumbs: [
        { category: 'console', message: '用户输入的笔记内容' },
        { category: 'ui', message: '私密笔记标题' },
        { category: 'fetch', data: { url: '/api/notes?content=私密', status_code: 200 } }
      ]
    };

    const result = beforeSendFrontend(event);
    expect(result.request.url).toBe('https://quickmark.example/api/notes/1');
    expect(result.request.headers.Cookie).toBe('[Filtered]');
    expect(result.request.headers.Authorization).toBe('[Filtered]');
    expect(result.request.data).toBe('[Filtered]');
    expect(result.transaction).toMatch(/\/note\/2$/);
    expect(result.message).toContain('[Filtered Email]');
    expect(result.extra.noteContent).toBe('[Filtered]');
    expect(result.extra.password).toBe('[Filtered]');
    expect(result.extra.safeField).toBe('ok');
    expect(result.user.email).toBe('[Filtered]');
    expect(result.breadcrumbs).toHaveLength(1);
    expect(result.breadcrumbs[0].data.url).toMatch(/\/api\/notes$/);
    expect(result.breadcrumbs[0].data.status_code).toBe(200);
  });

  it('过滤异常堆栈里的变量', () => {
    const event = {
      exception: {
        values: [{
          value: 'cannot read token abc',
          stacktrace: { frames: [{ vars: { accessToken: 'abc', count: 3 } }] }
        }]
      }
    };
    const result = beforeSendFrontend(event);
    expect(result.exception.values[0].value).toContain('[Filtered]');
    expect(result.exception.values[0].stacktrace.frames[0].vars.accessToken).toBe('[Filtered]');
    expect(result.exception.values[0].stacktrace.frames[0].vars.count).toBe(3);
  });
});
