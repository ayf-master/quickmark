/**
 * Prisma Client 单例
 *
 * 全应用唯一的数据库访问入口。server.js 不再保留 mysql2 pool 回退分支,
 * 所有业务 API 通过 prisma/dal.js 调用这里的单例。
 *
 * 健康检查: GET /api/health → 调 prisma.$queryRaw`SELECT 1` 验证 DB 可达
 * 优雅关闭: process.on('SIGTERM'/'SIGINT') 调 prisma.$disconnect() 释放连接
 */
const { PrismaClient } = require('@prisma/client');

let instance = null;

function getPrisma() {
  if (instance) return instance;
  instance = new PrismaClient({
    log: process.env.PRISMA_LOG ? ['query', 'warn', 'error'] : ['warn', 'error'],
    // 显式 datasource 覆盖 schema.prisma, 避免 .env 偶发解析不到
    datasources: {
      db: {
        url: process.env.DATABASE_URL
      }
    }
  });
  return instance;
}

// 启动期健康检查: 跑 SELECT 1, 失败则拒绝启动 (fail fast)
async function ping() {
  const prisma = getPrisma();
  await prisma.$queryRaw`SELECT 1 AS ok`;
}

// 优雅关闭: 释放 Prisma Client 内部连接池
async function disconnect() {
  if (instance) {
    await instance.$disconnect();
    instance = null;
  }
}

module.exports = { getPrisma, ping, disconnect };
