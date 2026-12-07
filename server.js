/**
 * server.js — QuickMark 后端
 * 单轨架构: 所有业务 API 走 Prisma DAL, 不再保留 mysql2 pool 回退分支。
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const cache = require('./src/utils/cache');
const logger = require('./src/utils/logger');
const sentry = require('./src/utils/sentry');
const metrics = require('./src/utils/metrics');
const settingsDAL = require('./prisma/settings');
const dal = require('./prisma/dal');
const authMw = require('./prisma/auth');

require('dotenv').config();
sentry.initSentry();

const app = express();
const PORT = process.env.PORT || 3000;

metrics.initDbMetrics(() => app.locals.prisma);

if (process.env.TRUST_PROXY) {
  app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY)
    ? Number(process.env.TRUST_PROXY)
    : process.env.TRUST_PROXY);
  logger.info(`已启用 trust proxy: ${process.env.TRUST_PROXY}`);
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    logger.error(`缺少环境变量: ${name}, 请在 .env 中配置或由运行环境注入`);
    process.exit(1);
  }
  return value;
}

requireEnv('DATABASE_URL');
authMw.requireJwtSecret();

let prismaModule;

async function initDB() {
  prismaModule = require('./prisma/client-init');
  const prisma = prismaModule.getPrisma();
  await prisma.$queryRaw`SELECT 1`;
  app.locals.prisma = prisma;
  logger.info('Prisma 客户端连接成功');
  await cache.init(process.env.REDIS_URL);
  logger.info('Redis 缓存初始化' + (cache.isConnected() ? ' (已连接)' : ' (不可用, 降级直查 MySQL)'));
}

function sentryConnectSources() {
  const dsn = process.env.VITE_SENTRY_DSN || process.env.SENTRY_DSN;
  if (!dsn) return [];
  try {
    return [new URL(dsn).origin];
  } catch {
    logger.warn('Sentry DSN 格式无效, CSP connect-src 未放行上报域名');
    return [];
  }
}

app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      'default-src': ["'self'"],
      'base-uri': ["'none'"],
      'object-src': ["'none'"],
      'frame-ancestors': ["'none'"],
      'form-action': ["'self'"],
      // 哈希对应 index.html 里防 FOUC 的主题脚本; 改动该脚本后需重算
      'script-src': ["'self'", "'sha256-v7pXrLG/+4npqquSSJ4oGXlophJtZ5Ms7dJYu5Fe+Vc='"],
      'style-src': ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
      'font-src': ["'self'", 'data:', 'https://cdn.jsdelivr.net'],
      'img-src': ["'self'", 'data:', 'blob:', 'https:'],
      'connect-src': ["'self'", ...sentryConnectSources()]
    }
  },
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

if (sentry.getSentry()) {
  app.use(sentry.getSentry().Handlers.requestHandler());
}

app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    metrics.observeRequest(req, res, duration);
    if (req.path.startsWith('/api/')) {
      logger.info({
        method: req.method,
        url: req.originalUrl,
        status: res.statusCode,
        duration: duration + 'ms',
        userId: req.user ? req.user.id : null
      }, req.method + ' ' + req.originalUrl + ' ' + res.statusCode);
    }
  });
  next();
});

app.use(authMw.attachUser);

app.use('/api/auth', require('./prisma/routes-auth'));
app.use('/api/feedback', require('./prisma/routes-feedback'));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  message: { error: '请求过于频繁, 请稍后再试' },
  standardHeaders: true,
  legacyHeaders: false
});
app.use('/api', apiLimiter);

app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/auth/')) return next();
  if (req.path.startsWith('/share/')) return next(); // 公开只读分享, 无需登录
  if (req.path === '/health') return next();
  authMw.requireAuth(req, res, (err) => {
    if (err) return;
    if (process.env.REQUIRE_EMAIL_VERIFICATION === '1' && req.user.emailVerified === false) {
      return res.status(403).json({ error: '请先验证邮箱' });
    }
    authMw.csrfProtection(req, res, next);
  });
});

app.use('/api/review', require('./prisma/routes-review'));

const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
}
app.use(express.static(path.join(__dirname, 'public')));

const UPLOAD_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const UPLOAD_MAX_FILES = Number(process.env.UPLOAD_MAX_FILES_PER_USER || 200);
const UPLOAD_MAX_BYTES = Number(process.env.UPLOAD_MAX_BYTES_PER_USER || 100 * 1024 * 1024);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /^image\/(png|jpe?g|gif|webp|bmp|ico)$/i.test(file.mimetype);
    cb(ok ? null : new Error('仅支持 PNG/JPEG/GIF/WebP/BMP/ICO 图片'), ok);
  }
});

const IMAGE_SIGNATURES = [
  { ext: '.png', test: b => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a },
  { ext: '.jpg', test: b => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: '.gif', test: b => b.length >= 6 && (b.toString('ascii', 0, 6) === 'GIF87a' || b.toString('ascii', 0, 6) === 'GIF89a') },
  { ext: '.webp', test: b => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  { ext: '.bmp', test: b => b.length >= 2 && b.toString('ascii', 0, 2) === 'BM' },
  { ext: '.ico', test: b => b.length >= 4 && b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00 }
];

function detectImageExt(buffer) {
  if (!buffer || buffer.length < 12) return null;
  const hit = IMAGE_SIGNATURES.find(sig => sig.test(buffer));
  return hit ? hit.ext : null;
}

app.use('/uploads', express.static(UPLOAD_DIR, {
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('Cache-Control', 'public, max-age=604800')
}));

app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '未收到文件' });
    const ext = detectImageExt(req.file.buffer);
    if (!ext) return res.status(400).json({ error: '文件内容不是受支持的图片格式' });

    const prisma = prismaModule.getPrisma();
    const usage = await dal.getUploadUsage(req.user.id, prisma);
    if (usage._count.id >= UPLOAD_MAX_FILES ||
        (usage._sum.size || 0) + req.file.size > UPLOAD_MAX_BYTES) {
      return res.status(429).json({ error: '图片存储空间已满, 请清理旧图片' });
    }

    const filename = Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex') + ext;
    const filePath = path.join(UPLOAD_DIR, filename);
    await fs.promises.writeFile(filePath, req.file.buffer, { flag: 'wx' });
    try {
      await dal.createUpload({
        filename,
        userId: req.user.id,
        size: req.file.size,
        mimeType: req.file.mimetype
      }, prisma);
    } catch (dbErr) {
      await fs.promises.unlink(filePath).catch(() => {});
      throw dbErr;
    }
    res.json({
      url: '/uploads/' + filename,
      filename,
      size: req.file.size,
      mimetype: req.file.mimetype
    });
  } catch (err) {
    logger.error('上传失败:', err);
    res.status(500).json({ error: '上传失败' });
  }
});

if (sentry.getSentry()) {
  app.use(sentry.getSentry().Handlers.errorHandler());
}

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: '上传错误: ' + err.message });
  }
  if (err) {
    logger.error('请求错误:', err.message);
    sentry.captureException(err);
    return res.status(400).json({ error: err.statusCode && err.statusCode < 500
      ? err.message
      : '请求处理失败' });
  }
  next();
});

app.get('/api/health', async (req, res) => {
  const base = {
    status: 'ok',
    mode: 'prisma',
    uptime: process.uptime(),
    version: process.env.APP_VERSION || '1.0.0',
    timestamp: new Date().toISOString()
  };
  try {
    await prismaModule.ping();
    base.db = 'up';
    res.json(base);
  } catch (err) {
    sentry.captureException(err, { tags: { label: 'health-check' } });
    res.status(500).json({ ...base, status: 'error', db: 'down', error: 'database unavailable' });
  }
});

if (process.env.METRICS_ENABLED === '1') {
  app.get('/metrics', metrics.createMetricsHandler());
}

function handleApiError(res, err, label) {
  logger.error(`${label} 失败:`, err);
  sentry.captureException(err, { tags: { label } });
  const status = err.statusCode || 500;
  const message = status < 500
    ? (err.message || `${label}失败`)
    : `${label}失败, 请稍后重试`;
  res.status(status).json({ error: message });
}

function invalidateNoteCache(userId, noteId) {
  const keys = ['cat_tree:user:' + userId];
  if (noteId) keys.push('note:' + userId + ':' + noteId);
  cache.del(...keys).catch(() => {});
}

function invalidateCategoryCache(userId) {
  cache.del('cat_tree:user:' + userId).catch(() => {});
}

function invalidateTagCache(userId) {
  cache.del('tag_list:user:' + userId).catch(() => {});
}

app.get('/api/notes', async (req, res) => {
  try {
    const prisma = prismaModule.getPrisma();
    res.json(await dal.listNotes(req.user.id, req.query, prisma));
  } catch (err) {
    handleApiError(res, err, '获取笔记列表');
  }
});

app.get('/api/notes/:id', async (req, res) => {
  try {
    const prisma = prismaModule.getPrisma();
    const note = await dal.getNote(req.user.id, req.params.id, prisma);
    if (!note) return res.status(404).json({ error: '笔记未找到' });
    res.json(note);
  } catch (err) {
    handleApiError(res, err, '获取笔记');
  }
});

// ==================== 公开分享（只读，无需登录） ====================
app.get('/api/share/:token', async (req, res) => {
  try {
    const data = await dal.getSharedNote(req.params.token, prismaModule.getPrisma());
    if (!data) return res.status(404).json({ error: '分享不存在或已失效' });
    // 公开页不缓存到中间层, 撤销要立即生效; 也不要被搜索引擎索引
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.json(data);
  } catch (err) {
    handleApiError(res, err, '读取分享');
  }
});

// ==================== 笔记的分享管理（需登录） ====================
app.get('/api/notes/:id/share', async (req, res) => {
  try {
    res.json({ share: await dal.getShare(req.user.id, req.params.id, prismaModule.getPrisma()) });
  } catch (err) {
    handleApiError(res, err, '获取分享链接');
  }
});

app.post('/api/notes/:id/share', async (req, res) => {
  try {
    const share = await dal.createShare(req.user.id, req.params.id, req.body, prismaModule.getPrisma());
    res.json({ share });
  } catch (err) {
    handleApiError(res, err, '创建分享链接');
  }
});

app.delete('/api/notes/:id/share', async (req, res) => {
  try {
    res.json(await dal.revokeShare(req.user.id, req.params.id, prismaModule.getPrisma()));
  } catch (err) {
    handleApiError(res, err, '撤销分享链接');
  }
});

// ==================== 版本历史 ====================
app.get('/api/notes/:id/revisions', async (req, res) => {
  try {
    const prisma = prismaModule.getPrisma();
    res.json(await dal.listRevisions(req.user.id, req.params.id, prisma));
  } catch (err) {
    handleApiError(res, err, '获取版本列表');
  }
});

app.get('/api/notes/:id/revisions/:revId', async (req, res) => {
  try {
    const prisma = prismaModule.getPrisma();
    res.json(await dal.getRevision(req.user.id, req.params.id, req.params.revId, prisma));
  } catch (err) {
    handleApiError(res, err, '获取版本内容');
  }
});

app.post('/api/notes/:id/revisions/:revId/restore', async (req, res) => {
  try {
    const prisma = prismaModule.getPrisma();
    const note = await dal.restoreRevision(req.user.id, req.params.id, req.params.revId, prisma);
    invalidateNoteCache(req.user.id, req.params.id);
    res.json(note);
  } catch (err) {
    handleApiError(res, err, '恢复版本');
  }
});

app.post('/api/notes', async (req, res) => {
  try {
    const prisma = prismaModule.getPrisma();
    const note = await dal.createNote(req.user.id, req.body, prisma);
    invalidateNoteCache(req.user.id);
    if (req.body && req.body.tag_ids !== undefined) invalidateTagCache(req.user.id);
    res.status(201).json(note);
  } catch (err) {
    handleApiError(res, err, '创建笔记');
  }
});

app.put('/api/notes/:id', async (req, res) => {
  try {
    const prisma = prismaModule.getPrisma();
    const note = await dal.updateNote(req.user.id, req.params.id, req.body, prisma);
    invalidateNoteCache(req.user.id, req.params.id);
    // 只有标签发生变化时才影响标签计数缓存, 普通正文保存不动它
    if (req.body && req.body.tag_ids !== undefined) invalidateTagCache(req.user.id);
    res.json(note);
  } catch (err) {
    handleApiError(res, err, '更新笔记');
  }
});

app.delete('/api/notes/:id', async (req, res) => {
  try {
    const prisma = prismaModule.getPrisma();
    res.json(await dal.deleteNote(req.user.id, req.params.id, prisma));
    invalidateNoteCache(req.user.id, req.params.id);
    invalidateTagCache(req.user.id);
  } catch (err) {
    handleApiError(res, err, '删除笔记');
  }
});

app.patch('/api/notes/reorder', async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ error: 'ids 必须是数组' });
    const prisma = prismaModule.getPrisma();
    await prisma.$transaction(ids.map((id, i) =>
      prisma.note.updateMany({
        where: { id, userId: req.user.id },
        data: { position: i }
      })
    ));
    invalidateNoteCache(req.user.id);
    res.json({ success: true });
  } catch (err) {
    handleApiError(res, err, '笔记排序');
  }
});

app.get('/api/categories', async (req, res) => {
  try {
    res.json(await dal.listCategories(req.user.id, prismaModule.getPrisma()));
  } catch (err) {
    handleApiError(res, err, '获取分类');
  }
});

app.post('/api/categories', async (req, res) => {
  try {
    const cat = await dal.createCategory(req.user.id, req.body, prismaModule.getPrisma());
    invalidateCategoryCache(req.user.id);
    res.status(201).json(cat);
  } catch (err) {
    handleApiError(res, err, '创建分类');
  }
});

app.put('/api/categories/:id', async (req, res) => {
  try {
    const cat = await dal.updateCategory(req.user.id, req.params.id, req.body, prismaModule.getPrisma());
    invalidateCategoryCache(req.user.id);
    res.json(cat);
  } catch (err) {
    handleApiError(res, err, '更新分类');
  }
});

app.delete('/api/categories/:id', async (req, res) => {
  try {
    res.json(await dal.deleteCategory(req.user.id, req.params.id, prismaModule.getPrisma()));
    invalidateCategoryCache(req.user.id);
  } catch (err) {
    handleApiError(res, err, '删除分类');
  }
});

app.patch('/api/categories/reorder', async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ error: 'ids 必须是数组' });
    const prisma = prismaModule.getPrisma();
    await prisma.$transaction(ids.map((id, i) =>
      prisma.category.updateMany({
        where: { id, userId: req.user.id },
        data: { position: i }
      })
    ));
    invalidateCategoryCache(req.user.id);
    res.json({ success: true });
  } catch (err) {
    handleApiError(res, err, '分类排序');
  }
});

// ==================== 标签 ====================
app.get('/api/tags', async (req, res) => {
  try {
    res.json(await dal.listTags(req.user.id, prismaModule.getPrisma()));
  } catch (err) {
    handleApiError(res, err, '获取标签');
  }
});

app.post('/api/tags', async (req, res) => {
  try {
    const tag = await dal.createTag(req.user.id, req.body, prismaModule.getPrisma());
    invalidateTagCache(req.user.id);
    res.status(tag.existed ? 200 : 201).json(tag);
  } catch (err) {
    handleApiError(res, err, '创建标签');
  }
});

app.put('/api/tags/:id', async (req, res) => {
  try {
    const tag = await dal.updateTag(req.user.id, req.params.id, req.body, prismaModule.getPrisma());
    invalidateTagCache(req.user.id);
    // 标签名/色变了, 笔记上的标签也要刷新
    invalidateNoteCache(req.user.id);
    res.json(tag);
  } catch (err) {
    handleApiError(res, err, '更新标签');
  }
});

app.delete('/api/tags/:id', async (req, res) => {
  try {
    res.json(await dal.deleteTag(req.user.id, req.params.id, prismaModule.getPrisma()));
    invalidateTagCache(req.user.id);
    invalidateNoteCache(req.user.id);
  } catch (err) {
    handleApiError(res, err, '删除标签');
  }
});

app.get('/api/settings', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: '未登录' });
    res.json(await settingsDAL.getSettings(req.user.id, prismaModule.getPrisma()));
  } catch (err) {
    logger.warn('getSettings 降级:', err.message);
    res.json({ features: {} });
  }
});

app.put('/api/settings', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: '未登录' });
    res.json(await settingsDAL.setSettings(req.user.id, req.body, prismaModule.getPrisma()));
  } catch (err) {
    logger.warn('setSettings 降级:', err.message);
    res.json(settingsDAL.mergeSettings({ features: {} }, req.body));
  }
});

if (fs.existsSync(distDir)) {
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return res.status(404).json({ error: 'Not found' });
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

initDB()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      logger.info(`QuickMark 笔记应用已启动: http://localhost:${PORT}`);
    });
  })
  .catch(err => {
    logger.error('数据库连接失败:', err.message);
    logger.info('请先运行: npm run init-db');
    process.exit(1);
  });

async function shutdown() {
  if (prismaModule) await prismaModule.disconnect();
  await cache.disconnect();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
