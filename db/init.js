/**
 * QuickMark 数据库初始化 (全新环境 / 应急入口)
 *
 * 统一走 Prisma schema, 不再执行 v1 的 db/schema.sql:
 * 老 SQL 缺少 users / user_id / settings / review_cards / plan_data 等后续演进字段,
 * 用它初始化出来的库跟生产结构不一致。
 */
const { spawnSync } = require('child_process');
const path = require('path');

require('dotenv').config();

if (!process.env.DATABASE_URL) {
  console.error('\n❌ 缺少环境变量: DATABASE_URL');
  console.error('   请在 .env 中配置, 参考 .env.example\n');
  process.exit(1);
}

const root = path.resolve(__dirname, '..');
const bin = process.platform === 'win32' ? 'prisma.cmd' : 'prisma';
const result = spawnSync(
  path.join(root, 'node_modules', '.bin', bin),
  ['db', 'push', '--skip-generate'],
  { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }
);

if (result.error) {
  console.error('初始化失败:', result.error.message);
  process.exit(1);
}
if (result.status !== 0) {
  console.error('\n数据库结构同步失败。Prisma 检测到可能造成数据丢失时会拒绝执行,');
  console.error('请先备份并人工确认差异, 不要强行加 --accept-data-loss。\n');
  process.exit(result.status || 1);
}
console.log('数据库结构已按 prisma/schema.prisma 同步完成。');
