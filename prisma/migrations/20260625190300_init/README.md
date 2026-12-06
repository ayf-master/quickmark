# Migration `20260625190300_init`

## 目的
建立 Prisma Migrate 基线。此迁移现在包含幂等 DDL（表 + 外键都带存在性检查），空库和新环境都能重复执行。

## 历史说明
早期该迁移只用于登记 `_prisma_migrations`，结构由 `db/schema.sql` 创建。后来发现 v1 SQL 与最终 schema 差距很大（缺 users / user_id / settings / review_cards / plan_data），且 v3 迁移里的 `CREATE TABLE` 会与基线冲突。现已改为 `CREATE TABLE IF NOT EXISTS` + 条件外键，重复执行不会报错。

## 注意：迁移文件校验和
如果已有数据库用旧版本迁移文件执行过 `prisma migrate deploy`，修改历史文件会导致 checksum 不匹配。处理方式二选一：
- 用 `prisma migrate resolve --applied <迁移目录名>` 把旧记录标记为已应用；
- 或新环境直接用 `npm run init-db`（走 `prisma db push`，不依赖迁移历史）。

## 字段对照
| 表 | Prisma 模型 | 说明 |
|---|---|---|
| categories | Category | id / name / color / parent_id 自引用 / 时间戳 / idx_parent_name |
| notes | Note | id / title / content / is_pinned / 时间戳；user_id 等由 v3 补齐 |
| note_categories | NoteCategory | note_id + category_id 联合主键 + 双 FK CASCADE |
| users | User | 阶段 4 鉴权使用，v3 起正式建表 |

所有表 `DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`。
