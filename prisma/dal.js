/**
 * 数据访问层 (DAL) — Prisma ORM 包装
 *
 * 阶段 3 引入, 替换 server.js 里手写的 pool.query() 调用。
 * 阶段 4 改造: 每个函数加 userId 第一参数, 多用户隔离。
 *
 * 行为零变化:
 *   - 返回字段名 / 类型不变 (snake_case 来自 @map)
 *   - category_ids / category_names 仍用逗号分隔字符串
 *   - 错误码 / 错误消息不变
 *   - 401/403 抛带 statusCode 的 Error, server.js 统一处理
 */
const { Prisma } = require('@prisma/client');
const crypto = require('crypto');
const cache = require('../src/utils/cache');
const logger = require('../src/utils/logger');
const { parseSearchQuery } = require('./search-query');

// ==================== 用户 (User) ====================

/** 按 username 找用户 (登录用) */
async function findUserByUsername(username, prisma) {
  return prisma.user.findUnique({ where: { username } });
}

/** 按 id 找用户 (JWT 验证后 attachUser 用) */
async function findUserById(id, prisma) {
  return prisma.user.findUnique({ where: { id } });
}

/** 按 email 找用户 (找回密码用); 邮箱大小写不敏感 (MySQL 默认不区分) */
async function findUserByEmail(email, prisma) {
  if (!email || !email.trim()) return null;
  return prisma.user.findUnique({ where: { email: email.trim() } });
}

/** 写入重置 token 哈希 + 过期时间 (SHA-256 哈希, 不存明文) */
async function setPasswordResetToken(userId, tokenHash, expiresAt, prisma) {
  return prisma.user.update({
    where: { id: userId },
    data: { passwordResetToken: tokenHash, passwordResetExpires: expiresAt }
  });
}

/** 按 token 哈希找用户, 且未过期 (找回密码校验用) */
async function findUserByResetToken(tokenHash, prisma) {
  return prisma.user.findFirst({
    where: {
      passwordResetToken: tokenHash,
      passwordResetExpires: { gt: new Date() }
    }
  });
}

/** 清空重置 token (用完即废, 防重放) */
async function clearPasswordResetToken(userId, prisma) {
  return prisma.user.update({
    where: { id: userId },
    data: { passwordResetToken: null, passwordResetExpires: null }
  });
}

/** 写入邮箱验证码哈希与过期时间 */
async function setEmailVerificationCode(userId, tokenHash, expiresAt, prisma) {
  return prisma.user.update({
    where: { id: userId },
    data: { emailVerifyToken: tokenHash, emailVerifyExpires: expiresAt }
  });
}

/** 标记邮箱已验证, 并清除验证码 */
async function markEmailVerified(userId, prisma) {
  return prisma.user.update({
    where: { id: userId },
    data: {
      emailVerifiedAt: new Date(),
      emailVerifyToken: null,
      emailVerifyExpires: null
    }
  });
}

/** 记录当前有效的 refresh token jti (轮换时覆盖旧值) */
async function setRefreshJti(userId, jti, prisma) {
  return prisma.user.update({
    where: { id: userId },
    data: { refreshJti: jti }
  });
}

/** 清除 refresh token jti (登出 / 改密码时吊销会话) */
async function clearRefreshJti(userId, prisma) {
  return prisma.user.update({
    where: { id: userId },
    data: { refreshJti: null }
  });
}

/** 更新密码哈希 */
async function updatePassword(userId, passwordHash, prisma) {
  return prisma.user.update({
    where: { id: userId },
    data: { passwordHash }
  });
}

/** 创建用户 (注册用) */
async function createUser({ username, email, passwordHash, displayName, role }, prisma) {
  // 唯一性检查
  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) {
    const err = new Error('用户名已存在');
    err.statusCode = 409;
    throw err;
  }
  return prisma.user.create({
    data: {
      username,
      email: email || null,
      passwordHash,
      displayName: displayName || username,
      role: role || 'user'
    }
  });
}

// ==================== 工具 ====================

/** 拿一个分类及其所有后代 id (BFS, 防环) */
async function getDescendantIds(rootIds, prisma) {
  if (!rootIds || rootIds.length === 0) return [];
  const allIds = new Set();
  let frontier = [...rootIds];
  while (frontier.length > 0) {
    const rows = await prisma.category.findMany({
      where: { parentId: { in: frontier } },
      select: { id: true }
    });
    frontier = [];
    for (const r of rows) {
      if (!allIds.has(r.id)) {
        allIds.add(r.id);
        frontier.push(r.id);
      }
    }
  }
  return [...allIds, ...rootIds];
}

/** 给定一组"根"分类 id, 返回每个根 id 含其所有后代后聚合的笔记数 */
async function getCategoryNoteCounts(rootIds, prisma) {
  if (!rootIds || rootIds.length === 0) return {};
  const result = {};
  for (const rootId of rootIds) {
    const subtreeIds = await getDescendantIds([rootId], prisma);
    const count = await prisma.noteCategory.findMany({
      where: { categoryId: { in: subtreeIds } },
      select: { noteId: true },
      distinct: ['noteId']
    });
    result[rootId] = count.length;
  }
  return result;
}

/** 全文检索笔记 id (notes.title + notes.content, 需 ngram 解析器的 FULLTEXT 索引才生效)
 *  titleOnly: 只匹配标题 (对应搜索语法 title:)
 *  返回命中 id 列表; 若索引缺失/语法异常, 自动降级为 LIKE, 保证搜索始终可用 */
async function searchNoteIds(userId, search, prisma, { titleOnly = false } = {}) {
  const terms = search.trim().split(/\s+/).filter(Boolean).map(t => '+' + t + '*').join(' ');
  if (!terms) return [];
  try {
    const rows = titleOnly
      ? await prisma.$queryRaw`
          SELECT n.id FROM notes n
          WHERE n.user_id = ${userId}
            AND MATCH(n.title) AGAINST (${terms} IN BOOLEAN MODE)
        `
      : await prisma.$queryRaw`
          SELECT n.id FROM notes n
          WHERE n.user_id = ${userId}
            AND MATCH(n.title, n.content) AGAINST (${terms} IN BOOLEAN MODE)
        `;
    return rows.map(r => r.id);
  } catch (e) {
    logger.warn('FULLTEXT 搜索不可用, 降级 LIKE:', e.message);
    const notes = await prisma.note.findMany({
      where: {
        userId,
        OR: titleOnly
          ? [{ title: { contains: search } }]
          : [{ title: { contains: search } }, { content: { contains: search } }]
      },
      select: { id: true }
    });
    return notes.map(n => n.id);
  }
}

// ==================== 笔记 (Note) ====================

/** GET /api/notes — 笔记列表
 *  支持 search (含 tag:/cat:/title:/is:pinned 语法) / category_id / tag_id / pinned */
async function listNotes(userId, { search, category_id, tag_id, pinned }, prisma) {
  const where = { userId };  // 阶段 4: 多用户隔离
  const parsed = parseSearchQuery(search);

  // 关键词: 走 FULLTEXT + ngram 索引做中文全文检索, 失败自动降级 LIKE
  if (parsed.text) {
    const ids = await searchNoteIds(userId, parsed.text, prisma, { titleOnly: parsed.titleOnly });
    if (ids.length === 0) return [];
    where.id = { in: ids };
  }

  if (pinned === 'true' || pinned === true || parsed.pinned) {
    where.isPinned = true;
  }

  // 分类过滤: 显式 category_id 与 cat: 语法取并集
  const categoryFilter = new Set();
  if (category_id) {
    String(category_id).split(',').map(s => parseInt(s)).filter(Boolean)
      .forEach(id => categoryFilter.add(id));
  }
  if (parsed.categories.length > 0) {
    const named = await prisma.category.findMany({
      where: { userId, name: { in: parsed.categories } },
      select: { id: true }
    });
    if (named.length === 0) return [];
    named.forEach(c => categoryFilter.add(c.id));
  }
  if (categoryFilter.size > 0) {
    // 阶段 4: 验证传入的分类都归当前用户, 防止越权
    const owned = await prisma.category.findMany({
      where: { id: { in: [...categoryFilter] }, userId },
      select: { id: true }
    });
    const ownedIds = owned.map(c => c.id);
    if (ownedIds.length === 0) return [];
    const allIds = await getDescendantIds(ownedIds, prisma);
    where.categories = { some: { categoryId: { in: allIds } } };
  }

  // 标签过滤: 显式 tag_id 与 tag: 语法取并集
  const tagFilter = new Set();
  if (tag_id) {
    String(tag_id).split(',').map(s => parseInt(s)).filter(Boolean)
      .forEach(id => tagFilter.add(id));
  }
  if (parsed.tags.length > 0) {
    const named = await prisma.tag.findMany({
      where: { userId, name: { in: parsed.tags } },
      select: { id: true }
    });
    if (named.length === 0) return [];
    named.forEach(t => tagFilter.add(t.id));
  }
  if (tagFilter.size > 0) {
    // 同样先验证标签归属, 防止用别人的 tagId 探测
    const owned = await prisma.tag.findMany({
      where: { id: { in: [...tagFilter] }, userId },
      select: { id: true }
    });
    const ownedIds = owned.map(t => t.id);
    if (ownedIds.length === 0) return [];
    where.tags = { some: { tagId: { in: ownedIds } } };
  }

  const rows = await prisma.note.findMany({
    where,
    include: {
      categories: { include: { category: true } },
      tags: { include: { tag: true } }
    },
    // 不再按 is_pinned 置顶: 收藏只是个标记, 笔记应停在它本来的位置
    orderBy: [{ position: 'asc' }, { updatedAt: 'desc' }]
  });
  return rows.map(formatNote);
}

/** GET /api/notes/:id — 单条笔记 (鉴权后只能看自己)
 *  缓存 key 必须含 userId: 否则越权访问缓存的 null 会让真主人拿到 404 */
async function getNote(userId, id, prisma) {
  const noteId = parseInt(id);
  const cacheKey = 'note:' + userId + ':' + noteId;
  return cache.wrap(cacheKey, 600, async () => {
  const note = await prisma.note.findUnique({
    where: { id: noteId },
    include: {
      categories: { include: { category: true } },
      tags: { include: { tag: true } }
    }
  });
  if (!note || note.userId !== userId) return null;
  return formatNote(note);
  });
}

/** 校验标签归属并去重; 传 undefined 返回 [] */async function assertOwnedTagIds(userId, tagIds, prisma) {
  if (!Array.isArray(tagIds) || tagIds.length === 0) return [];
  const ids = [...new Set(tagIds.map(t => parseInt(t)).filter(Number.isInteger))];
  if (ids.length === 0) return [];
  const owned = await prisma.tag.findMany({
    where: { id: { in: ids }, userId },
    select: { id: true }
  });
  const ownedIds = new Set(owned.map(t => t.id));
  const invalid = ids.filter(tid => !ownedIds.has(tid));
  if (invalid.length > 0) {
    const err = new Error(`标签 ${invalid.join(',')} 不存在或不属于当前用户`);
    err.statusCode = 400;
    throw err;
  }
  return ids;
}

/** POST /api/notes — 创建笔记 */
async function createNote(userId, { title, content, category_ids, tag_ids }, prisma) {
  if (!title || !title.trim()) {
    const err = new Error('标题不能为空');
    err.statusCode = 400;
    throw err;
  }
  // 阶段 4: 验证分类都归当前用户
  if (category_ids && category_ids.length > 0) {
    const owned = await prisma.category.findMany({
      where: { id: { in: category_ids }, userId },
      select: { id: true }
    });
    const ownedIds = new Set(owned.map(c => c.id));
    const invalid = category_ids.filter(cid => !ownedIds.has(cid));
    if (invalid.length > 0) {
      const err = new Error(`分类 ${invalid.join(',')} 不存在或不属于当前用户`);
      err.statusCode = 400;
      throw err;
    }
  }
  // 新笔记排在列表末尾: position 取当前用户最大值 + 1
  // 原实现不设 position, 走 schema 默认值 0, 配合 orderBy position asc + updatedAt desc
  // 会让新笔记排到最前面, 与"新增内容在下面"的预期相反
  const maxPos = await prisma.note.aggregate({
    where: { userId },
    _max: { position: true }
  });
  const nextPosition = (maxPos._max.position ?? -1) + 1;

  const ownedTagIds = await assertOwnedTagIds(userId, tag_ids, prisma);

  const note = await prisma.note.create({
    data: {
      title: title.trim(),
      content: content || '',
      userId,
      position: nextPosition,
      categories: category_ids && category_ids.length > 0
        ? { create: category_ids.map(cid => ({ categoryId: cid })) }
        : undefined,
      tags: ownedTagIds.length > 0
        ? { create: ownedTagIds.map(tid => ({ tagId: tid })) }
        : undefined
    },
    include: {
      categories: { include: { category: true } },
      tags: { include: { tag: true } }
    }
  });
  return formatNote(note);
}

/** PUT /api/notes/:id — 更新笔记 */
async function updateNote(userId, id, { title, content, is_pinned, category_ids, tag_ids, planData }, prisma) {
  const noteId = parseInt(id);
  if (title !== undefined && !title.trim()) {
    const err = new Error('标题不能为空');
    err.statusCode = 400;
    throw err;
  }
  // 阶段 4: 先查笔记是否属于当前用户
  const existing = await prisma.note.findUnique({ where: { id: noteId } });
  if (!existing || existing.userId !== userId) {
    const err = new Error('笔记不存在');
    err.statusCode = 404;
    throw err;
  }
  // 真正改了标题/正文才留快照; 只改标签/分类/收藏不产生噪音
  const willChange = (title !== undefined && title.trim() !== existing.title)
    || (content !== undefined && content !== existing.content);
  if (willChange) {
    await maybeSnapshotRevision(userId, existing, {}, prisma);
  }

  const data = {};
  if (title !== undefined) data.title = title.trim();
  if (content !== undefined) data.content = content;
  if (is_pinned !== undefined) data.isPinned = is_pinned;
  if (planData !== undefined) data.planData = planData;

  const hasCategories = category_ids !== undefined;
  const hasTags = tag_ids !== undefined;

  // 分类/标签替换需要事务: 删旧 + 插新 + 验证归属
  if (hasCategories || hasTags) {
    if (hasCategories && category_ids.length > 0) {
      const owned = await prisma.category.findMany({
        where: { id: { in: category_ids }, userId },
        select: { id: true }
      });
      const ownedIds = new Set(owned.map(c => c.id));
      const invalid = category_ids.filter(cid => !ownedIds.has(cid));
      if (invalid.length > 0) {
        const err = new Error(`分类 ${invalid.join(',')} 不存在或不属于当前用户`);
        err.statusCode = 400;
        throw err;
      }
    }
    // 标签先校验归属; 自动保存会频繁带 tag_ids, 所以下面按差异写, 无变化不产生 SQL
    const nextTagIds = hasTags ? await assertOwnedTagIds(userId, tag_ids, prisma) : null;

    return prisma.$transaction(async (tx) => {
      if (hasCategories) {
        await tx.noteCategory.deleteMany({ where: { noteId } });
        if (category_ids.length > 0) {
          await tx.noteCategory.createMany({
            data: category_ids.map(cid => ({ noteId, categoryId: cid }))
          });
        }
      }
      if (hasTags) {
        const current = await tx.noteTag.findMany({ where: { noteId }, select: { tagId: true } });
        const before = new Set(current.map(r => r.tagId));
        const after = new Set(nextTagIds);
        const toAdd = [...after].filter(tid => !before.has(tid));
        const toRemove = [...before].filter(tid => !after.has(tid));
        if (toAdd.length > 0) {
          await tx.noteTag.createMany({ data: toAdd.map(tagId => ({ noteId, tagId })) });
        }
        if (toRemove.length > 0) {
          await tx.noteTag.deleteMany({ where: { noteId, tagId: { in: toRemove } } });
        }
      }
      return tx.note.update({
        where: { id: noteId },
        data,
        include: {
          categories: { include: { category: true } },
          tags: { include: { tag: true } }
        }
      }).then(formatNote);
    });
  }

  if (Object.keys(data).length === 0) {
    return getNote(userId, noteId, prisma);
  }
  const note = await prisma.note.update({
    where: { id: noteId },
    data,
    include: {
      categories: { include: { category: true } },
      tags: { include: { tag: true } }
    }
  });
  return formatNote(note);
}

/** DELETE /api/notes/:id — 删除笔记 (CASCADE 删关联) */
async function deleteNote(userId, id, prisma) {
  const noteId = parseInt(id);
  const existing = await prisma.note.findUnique({ where: { id: noteId } });
  if (!existing || existing.userId !== userId) {
    const err = new Error('笔记不存在');
    err.statusCode = 404;
    throw err;
  }
  await prisma.note.delete({ where: { id: noteId } });
  return { message: '删除成功' };
}

// ==================== 分类 (Category) ====================

/** GET /api/categories — 当前用户的全部分类 (扁平 + note_count 含后代) */
async function listCategories(userId, prisma) {
  return cache.wrap('cat_tree:user:' + userId, 300, async () => {
    const rows = await prisma.category.findMany({
    where: { userId },  // 阶段 4: 多用户隔离
    orderBy: [{ parentId: { sort: 'asc', nulls: 'first' } }, { position: 'asc' }, { name: 'asc' }]
  });
  const allIds = rows.map(r => r.id);
  const countMap = await getCategoryNoteCounts(allIds, prisma);
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    color: r.color,
    parent_id: r.parentId,
    // 必须回传 position: 前端靠它还原用户拖拽出来的顺序。
    // 缺这个字段前端全是 undefined → 退化成按名称排序 → 刷新后顺序"回到原样"
    position: r.position ?? 0,
    created_at: r.createdAt,
    updated_at: r.updatedAt,
    note_count: countMap[r.id] || 0
  }));
  });
}

/** POST /api/categories — 创建分类 */
async function createCategory(userId, { name, color, parent_id }, prisma) {
  if (!name || !name.trim()) {
    const err = new Error('分类名称不能为空');
    err.statusCode = 400;
    throw err;
  }
  if (parent_id) {
    const p = await prisma.category.findUnique({ where: { id: parent_id } });
    if (!p || p.userId !== userId) {  // 阶段 4: 父级必须归当前用户
      const err = new Error('父级分类不存在');
      err.statusCode = 400;
      throw err;
    }
  }
  const cat = await prisma.category.create({
    data: {
      name: name.trim(),
      color: color || '#6366f1',
      parentId: parent_id || null,
      userId
    }
  });
  // 转 snake_case + ISO, 与 listCategories 输出一致
  return {
    id: cat.id,
    name: cat.name,
    color: cat.color,
    parent_id: cat.parentId,
    created_at: cat.createdAt,
    updated_at: cat.updatedAt,
    note_count: 0
  };
}

/** PUT /api/categories/:id — 更新分类 (含循环防护) */
async function updateCategory(userId, id, { name, color, parent_id }, prisma) {
  const catId = parseInt(id);
  if (isNaN(catId)) {
    const err = new Error('无效的 ID');
    err.statusCode = 400;
    throw err;
  }
  if (name !== undefined && !name.trim()) {
    const err = new Error('分类名称不能为空');
    err.statusCode = 400;
    throw err;
  }
  // 阶段 4: 验证当前分类属于当前用户
  const existing = await prisma.category.findUnique({ where: { id: catId } });
  if (!existing || existing.userId !== userId) {
    const err = new Error('分类不存在');
    err.statusCode = 404;
    throw err;
  }
  if (parent_id !== undefined && parent_id !== null) {
    if (parent_id === catId) {
      const err = new Error('不能将分类设为自己的父级');
      err.statusCode = 400;
      throw err;
    }
    const descendants = await getDescendantIds([catId], prisma);
    if (descendants.includes(parent_id)) {
      const err = new Error('不能将分类移动到其子分类下');
      err.statusCode = 400;
      throw err;
    }
    const p = await prisma.category.findUnique({ where: { id: parent_id } });
    if (!p || p.userId !== userId) {
      const err = new Error('父级分类不存在');
      err.statusCode = 400;
      throw err;
    }
  }
  const data = {};
  if (name !== undefined) data.name = name.trim();
  if (color !== undefined) data.color = color;
  if (parent_id !== undefined) data.parentId = parent_id || null;

  if (Object.keys(data).length === 0) {
    const r = await prisma.category.findUnique({ where: { id: catId } });
    return {
      id: r.id, name: r.name, color: r.color,
      parent_id: r.parentId, created_at: r.createdAt, updated_at: r.updatedAt
    };
  }
  const r = await prisma.category.update({ where: { id: catId }, data });
  return {
    id: r.id, name: r.name, color: r.color,
    parent_id: r.parentId, created_at: r.createdAt, updated_at: r.updatedAt
  };
}

/** DELETE /api/categories/:id — 删除分类 (CASCADE 删子级 + 关联) */
async function deleteCategory(userId, id, prisma) {
  const catId = parseInt(id);
  const existing = await prisma.category.findUnique({ where: { id: catId } });
  if (!existing || existing.userId !== userId) {
    const err = new Error('分类不存在');
    err.statusCode = 404;
    throw err;
  }
  const childCount = await prisma.category.count({ where: { parentId: catId } });
  const noteCount = await prisma.noteCategory.findMany({
    where: { categoryId: catId },
    select: { noteId: true },
    distinct: ['noteId']
  });
  if (childCount > 0 || noteCount.length > 0) {
    logger.info(`删除分类 ${catId}: 含 ${childCount} 个子分类, ${noteCount.length} 个笔记关联`);
  }
  await prisma.category.delete({ where: { id: catId } });
  return { message: '删除成功', child_count: childCount, note_count: noteCount.length };
}

// ==================== 内部: 行格式化 ====================

/** 把 Prisma note 行格式化成与原 SQL 输出一致的对象 */
function formatNote(note) {
  const ids = note.categories.map(c => c.categoryId);
  const names = [...note.categories.map(c => c.category?.name).filter(Boolean)]
    .sort()
    .join(',');
  return {
    id: note.id,
    title: note.title,
    content: note.content,
    is_pinned: note.isPinned,
    position: note.position || 0,
    created_at: note.createdAt,
    updated_at: note.updatedAt,
    mastery: note.mastery ?? 0,
    planData: note.planData || null,
    category_ids: ids,
    category_names: names ? names.split(',') : [],
    tags: (note.tags || [])
      .filter(t => t.tag && t.tag.name)
      .map(t => ({ id: t.tagId, name: t.tag.name, color: t.tag.color }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  };
}

// ==================== 版本历史 (NoteRevision) ====================

const REVISION_WINDOW_MS = 5 * 60 * 1000;   // 5 分钟内的连续保存合并成一版
const REVISION_MIN_DELTA = 200;             // 或内容长度变化超过 200 字才另起一版
const REVISION_MAX_PER_NOTE = 50;
const REVISION_TTL_DAYS = 90;

/** 给"改动前"的笔记状态留一份快照
 *  force: 回滚前强制留档 (否则回滚后无法撤销)
 *  返回新建的快照; 被合并/跳过时返回 null */
async function maybeSnapshotRevision(userId, note, { source = 'auto', force = false } = {}, prisma) {
  const now = Date.now();
  const latest = await prisma.noteRevision.findFirst({
    where: { noteId: note.id, userId },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, content: true }
  });

  if (!force && latest) {
    const withinWindow = now - new Date(latest.createdAt).getTime() < REVISION_WINDOW_MS;
    const delta = Math.abs((note.content || '').length - (latest.content || '').length);
    if (withinWindow && delta < REVISION_MIN_DELTA) return null;
  }

  const rev = await prisma.noteRevision.create({
    data: {
      noteId: note.id,
      userId,
      title: note.title,
      content: note.content || '',
      planData: note.planData ?? undefined,
      source
    }
  });

  // 清理超量旧版 + 过期版本
  const overflow = await prisma.noteRevision.findMany({
    where: { noteId: note.id, userId },
    orderBy: { createdAt: 'desc' },
    skip: REVISION_MAX_PER_NOTE,
    select: { id: true }
  });
  if (overflow.length > 0) {
    await prisma.noteRevision.deleteMany({ where: { id: { in: overflow.map(r => r.id) } } });
  }
  const cutoff = new Date(now - REVISION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await prisma.noteRevision.deleteMany({
    where: { noteId: note.id, userId, createdAt: { lt: cutoff } }
  });

  return rev;
}

/** 校验笔记归属 */
async function assertOwnedNote(userId, noteId, prisma) {
  const id = parseInt(noteId);
  const note = await prisma.note.findUnique({ where: { id } });
  if (!note || note.userId !== userId) {
    const err = new Error('笔记不存在');
    err.statusCode = 404;
    throw err;
  }
  return note;
}

/** GET /api/notes/:id/revisions — 版本列表 (不含正文, 只给长度用于展示) */
async function listRevisions(userId, noteId, prisma) {
  const note = await assertOwnedNote(userId, noteId, prisma);
  const rows = await prisma.noteRevision.findMany({
    where: { noteId: note.id, userId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, title: true, source: true, createdAt: true, content: true }
  });
  return rows.map(r => ({
    id: r.id,
    title: r.title,
    source: r.source,
    created_at: r.createdAt,
    size: (r.content || '').length
  }));
}

/** GET /api/notes/:id/revisions/:revId — 单个版本全文 */
async function getRevision(userId, noteId, revId, prisma) {
  const note = await assertOwnedNote(userId, noteId, prisma);
  const rev = await prisma.noteRevision.findFirst({
    where: { id: parseInt(revId), noteId: note.id, userId }
  });
  if (!rev) {
    const err = new Error('版本不存在');
    err.statusCode = 404;
    throw err;
  }
  return {
    id: rev.id,
    title: rev.title,
    content: rev.content || '',
    planData: rev.planData || null,
    source: rev.source,
    created_at: rev.createdAt
  };
}

/** POST /api/notes/:id/revisions/:revId/restore — 回滚
 *  回滚前先把当前状态强制存一版, 否则"点错了"就没有退路 */
async function restoreRevision(userId, noteId, revId, prisma) {
  const existing = await assertOwnedNote(userId, noteId, prisma);
  const rev = await prisma.noteRevision.findFirst({
    where: { id: parseInt(revId), noteId: existing.id, userId }
  });
  if (!rev) {
    const err = new Error('版本不存在');
    err.statusCode = 404;
    throw err;
  }

  await maybeSnapshotRevision(userId, existing, { source: 'restore', force: true }, prisma);

  const note = await prisma.note.update({
    where: { id: existing.id },
    data: {
      title: rev.title,
      content: rev.content || '',
      planData: rev.planData ?? Prisma.JsonNull
    },
    include: {
      categories: { include: { category: true } },
      tags: { include: { tag: true } }
    }
  });
  return formatNote(note);
}

// ==================== 公开分享 (NoteShare) ====================

const SHARE_TOKEN_BYTES = 18; // base64url → 24 字符, 不可枚举

function shareIsActive(share) {
  if (!share) return false;
  if (share.revokedAt) return false;
  if (share.expiresAt && share.expiresAt.getTime() <= Date.now()) return false;
  return true;
}

function formatShare(share) {
  return {
    token: share.token,
    expires_at: share.expiresAt,
    created_at: share.createdAt
  };
}

/** GET /api/notes/:id/share — 当前有效的分享链接 (没有则 null) */
async function getShare(userId, noteId, prisma) {
  const note = await assertOwnedNote(userId, noteId, prisma);
  const share = await prisma.noteShare.findFirst({
    where: { noteId: note.id, userId, revokedAt: null },
    orderBy: { createdAt: 'desc' }
  });
  return shareIsActive(share) ? formatShare(share) : null;
}

/** POST /api/notes/:id/share — 创建分享链接
 *  已有有效链接时直接复用, 避免同一篇笔记堆一堆 token */
async function createShare(userId, noteId, { expiresInDays = null } = {}, prisma) {
  const note = await assertOwnedNote(userId, noteId, prisma);

  const existing = await prisma.noteShare.findFirst({
    where: { noteId: note.id, userId, revokedAt: null },
    orderBy: { createdAt: 'desc' }
  });
  if (shareIsActive(existing)) return formatShare(existing);

  const days = Number(expiresInDays);
  const expiresAt = Number.isFinite(days) && days > 0
    ? new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    : null;

  const share = await prisma.noteShare.create({
    data: {
      token: crypto.randomBytes(SHARE_TOKEN_BYTES).toString('base64url'),
      noteId: note.id,
      userId,
      expiresAt
    }
  });
  return formatShare(share);
}

/** DELETE /api/notes/:id/share — 撤销该笔记所有未撤销的分享链接 */
async function revokeShare(userId, noteId, prisma) {
  const note = await assertOwnedNote(userId, noteId, prisma);
  const result = await prisma.noteShare.updateMany({
    where: { noteId: note.id, userId, revokedAt: null },
    data: { revokedAt: new Date() }
  });
  return { revoked: result.count };
}

/** 公开读取: GET /api/share/:token — 只吐标题/正文/更新时间 */
async function getSharedNote(token, prisma) {
  const share = await prisma.noteShare.findUnique({
    where: { token: String(token || '') },
    include: { note: true }
  });
  if (!shareIsActive(share) || !share.note) return null;
  return {
    title: share.note.title,
    content: share.note.content || '',
    updated_at: share.note.updatedAt
  };
}

// ==================== 标签 (Tag) ====================

const MAX_TAGS_PER_USER = 200;
const MAX_TAG_NAME = 50;

function normalizeTagName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ');
}

/** GET /api/tags — 当前用户全部标签 + 笔记数 */
async function listTags(userId, prisma) {
  return cache.wrap('tag_list:user:' + userId, 300, async () => {
    const rows = await prisma.tag.findMany({
      where: { userId },
      orderBy: { name: 'asc' }
    });
    const ids = rows.map(r => r.id);
    // 标签本身归用户所有, 统计时按 tagId 聚合即可 (note_tags 只可能挂在本用户的笔记上)
    const counts = ids.length > 0
      ? await prisma.noteTag.groupBy({
          by: ['tagId'],
          where: { tagId: { in: ids } },
          _count: { _all: true }
        })
      : [];
    const countMap = Object.fromEntries(counts.map(c => [c.tagId, c._count._all]));
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      color: r.color,
      note_count: countMap[r.id] || 0,
      created_at: r.createdAt
    }));
  });
}

/** POST /api/tags — 创建标签 (同用户重名视为已存在, 直接返回原有) */
async function createTag(userId, { name, color }, prisma) {
  const clean = normalizeTagName(name);
  if (!clean) {
    const err = new Error('标签名称不能为空');
    err.statusCode = 400;
    throw err;
  }
  if (clean.length > MAX_TAG_NAME) {
    const err = new Error(`标签名称不能超过 ${MAX_TAG_NAME} 个字符`);
    err.statusCode = 400;
    throw err;
  }
  const total = await prisma.tag.count({ where: { userId } });
  if (total >= MAX_TAGS_PER_USER) {
    const err = new Error(`标签数量已达上限 (${MAX_TAGS_PER_USER} 个)`);
    err.statusCode = 400;
    throw err;
  }
  const existing = await prisma.tag.findFirst({ where: { userId, name: clean } });
  if (existing) {
    return { id: existing.id, name: existing.name, color: existing.color, note_count: 0, existed: true };
  }
  const tag = await prisma.tag.create({
    data: { name: clean, color: color || '#6366f1', userId }
  });
  return { id: tag.id, name: tag.name, color: tag.color, note_count: 0 };
}

/** PUT /api/tags/:id — 改名 / 改色 */
async function updateTag(userId, id, { name, color }, prisma) {
  const tagId = parseInt(id);
  const existing = await prisma.tag.findUnique({ where: { id: tagId } });
  if (!existing || existing.userId !== userId) {
    const err = new Error('标签不存在');
    err.statusCode = 404;
    throw err;
  }
  const data = {};
  if (name !== undefined) {
    const clean = normalizeTagName(name);
    if (!clean) {
      const err = new Error('标签名称不能为空');
      err.statusCode = 400;
      throw err;
    }
    if (clean.length > MAX_TAG_NAME) {
      const err = new Error(`标签名称不能超过 ${MAX_TAG_NAME} 个字符`);
      err.statusCode = 400;
      throw err;
    }
    const dup = await prisma.tag.findFirst({
      where: { userId, name: clean, id: { not: tagId } }
    });
    if (dup) {
      const err = new Error('已存在同名标签');
      err.statusCode = 400;
      throw err;
    }
    data.name = clean;
  }
  if (color !== undefined) data.color = color;
  const tag = await prisma.tag.update({ where: { id: tagId }, data });
  return { id: tag.id, name: tag.name, color: tag.color };
}

/** DELETE /api/tags/:id — 删除标签 (note_tags 靠外键级联清理) */
async function deleteTag(userId, id, prisma) {
  const tagId = parseInt(id);
  const existing = await prisma.tag.findUnique({ where: { id: tagId } });
  if (!existing || existing.userId !== userId) {
    const err = new Error('标签不存在');
    err.statusCode = 404;
    throw err;
  }
  await prisma.tag.delete({ where: { id: tagId } });
  return { message: '删除成功' };
}


// ===== 意见反馈 =====
async function createFeedback({ content, contact, userId }, prisma) {
  return prisma.feedback.create({
    data: { content, contact: contact || null, userId: userId || null }
  });
}

async function listFeedback(page = 1, pageSize = 20, prisma) {
  const skip = (page - 1) * pageSize;
  const [items, total] = await Promise.all([
    prisma.feedback.findMany({
      orderBy: { createdAt: 'desc' },
      skip,
      take: pageSize,
      include: { owner: { select: { username: true, displayName: true } } }
    }),
    prisma.feedback.count()
  ]);
  return { items, total, page, pageSize };
}

async function deleteFeedback(id, prisma) {
  return prisma.feedback.delete({ where: { id } });
}

// ===== 上传文件 =====
async function createUpload({ filename, userId, size, mimeType }, prisma) {
  return prisma.upload.create({
    data: { filename, userId, size, mimeType }
  });
}

async function getUploadUsage(userId, prisma) {
  return prisma.upload.aggregate({
    where: { userId },
    _count: { id: true },
    _sum: { size: true }
  });
}

async function listUploadsBefore(cutoff, prisma) {
  return prisma.upload.findMany({
    where: { createdAt: { lt: cutoff } },
    orderBy: { createdAt: 'asc' }
  });
}

async function deleteUploadRecord(id, prisma) {
  return prisma.upload.delete({ where: { id } });
}

module.exports = {
  // 用户
  findUserByUsername,
  findUserById,
  findUserByEmail,
  setPasswordResetToken,
  findUserByResetToken,
  clearPasswordResetToken,
  setEmailVerificationCode,
  markEmailVerified,
  setRefreshJti,
  clearRefreshJti,
  updatePassword,
  createUser,
  // 工具
  getDescendantIds,
  getCategoryNoteCounts,
  // 笔记
  listNotes,
  getNote,
  createNote,
  updateNote,
  deleteNote,
  // 版本历史
  listRevisions,
  getRevision,
  restoreRevision,
  // 公开分享
  getShare,
  createShare,
  revokeShare,
  getSharedNote,
  // 分类
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  // 标签
  listTags,
  createTag,
  updateTag,
  deleteTag,
  createFeedback,
  listFeedback,
  deleteFeedback,
  createUpload,
  getUploadUsage,
  listUploadsBefore,
  deleteUploadRecord
};
