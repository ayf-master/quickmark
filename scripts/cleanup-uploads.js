require('dotenv').config();
const fs = require('fs');
const path = require('path');
const dal = require('../prisma/dal');
const { getPrisma, disconnect } = require('../prisma/client-init');
const logger = require('../src/utils/logger');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
const RETENTION_DAYS = Number(process.env.UPLOAD_RETENTION_DAYS || 30);

async function main() {
  const prisma = getPrisma();
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const rows = await dal.listUploadsBefore(cutoff, prisma);
  let removed = 0;
  let kept = 0;

  for (const row of rows) {
    const inUse = await prisma.note.findFirst({
      where: { content: { contains: row.filename } },
      select: { id: true }
    });
    if (inUse) {
      kept++;
      continue;
    }
    await fs.promises.unlink(path.join(UPLOAD_DIR, row.filename)).catch(err => {
      if (err.code !== 'ENOENT') throw err;
    });
    await dal.deleteUploadRecord(row.id, prisma);
    removed++;
  }

  logger.info(`[清理上传] 检查 ${rows.length} 个过期文件, 删除 ${removed}, 因仍被笔记引用保留 ${kept}`);
}

main()
  .catch(err => {
    logger.error('[清理上传] 失败:', err.message);
    process.exitCode = 1;
  })
  .finally(disconnect);
