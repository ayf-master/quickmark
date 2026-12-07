/**
 * Markdown / Obsidian 导入
 *
 * 分两层:
 *   - 纯函数: zip 解包、front-matter 解析、导入计划构建、附件引用重写 (可单测)
 *   - importBundle: 落库 (分类树 / 标签 / 笔记) + 附件落盘, 落盘动作由调用方注入
 *
 * 设计取舍:
 *   - 不引入 zip 依赖: 只需要 central directory + inflateRaw, 顺便自己处理
 *     Windows 资源管理器压缩出来的 GBK 文件名 (中文文件夹名很常见)
 *   - 只导入 .md 与图片; .obsidian/.trash/node_modules 整个跳过
 *   - 附件只上传"正文真的引用了的"图, 不把整包图片都塞进用户配额
 */
const zlib = require('zlib');
const { detectImageMeta } = require('./image-type');

const MAX_ENTRIES = 5000;
const MAX_UNCOMPRESSED = 80 * 1024 * 1024;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_NOTES = 300;
const MAX_ATTACHMENTS = 200;
const MAX_CATEGORY_DEPTH = 6;
const MAX_TAGS_PER_USER = 200;
const MAX_TAGS_PER_NOTE = 20;

const SKIP_SEGMENTS = new Set([
  '.obsidian', '.trash', '.git', '.github', 'node_modules', '__MACOSX', '.idea', '.vscode'
]);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico']);
const MD_EXTS = new Set(['md', 'markdown']);

const WIKI_EMBED_RE = /!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g;
const MD_IMAGE_RE = /!\[([^\]]*)\]\(\s*<?([^)>\s]+)>?(?:\s+"[^"]*")?\s*\)/g;

function badRequest(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

// ==================== zip ====================

function findEocd(buf) {
  const start = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= start; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

/**
 * zip 里的文件名编码: 规范说"不标 UTF-8 就是 CP437", 但实际上 Windows 资源管理器
 * 压缩中文名时用的是本地代码页 (GBK) 且不置 UTF-8 标志位, 所以这里按
 * "声明 UTF-8 → 试 UTF-8 → 退回 GBK" 三层来, 中文文件夹名才不会变乱码
 */
function decodeZipName(bytes, flags) {
  if (flags & 0x800) return bytes.toString('utf8');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (e) {
    try {
      return new TextDecoder('gbk').decode(bytes);
    } catch (e2) {
      return bytes.toString('latin1');
    }
  }
}

function isZipBuffer(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 4
    && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05);
}

/** 读 zip 中央目录, 返回 [{ name, data }]; 目录项/不支持项直接跳过 */
function readZipEntries(buffer) {
  if (!isZipBuffer(buffer) || buffer.length < 22) throw badRequest('不是有效的 zip 文件');
  const eocd = findEocd(buffer);
  if (eocd < 0) throw badRequest('zip 文件已损坏或使用了不支持的 zip64 格式');

  const total = buffer.readUInt16LE(eocd + 10);
  let p = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  let totalBytes = 0;

  for (let i = 0; i < total; i += 1) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50) break;

    const flags = buffer.readUInt16LE(p + 8);
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const uncompSize = buffer.readUInt32LE(p + 24);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const localOffset = buffer.readUInt32LE(p + 42);
    const name = decodeZipName(buffer.slice(p + 46, p + 46 + nameLen), flags);
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    // zip64 的三个字段都是 0xFFFFFFFF, 这里不支持 (单个文件 >4GB 的场景)
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) continue;
    if (uncompSize > MAX_ENTRY_BYTES || compSize > MAX_ENTRY_BYTES) continue;
    if (localOffset + 30 > buffer.length) continue;

    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buffer.length) continue;

    const raw = buffer.slice(dataStart, dataEnd);
    let data = null;
    if (method === 0) {
      data = raw;
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES });
      } catch (e) {
        continue;
      }
    } else {
      continue; // bzip2/lzma 等格式不支持, 静默跳过
    }

    totalBytes += data.length;
    if (totalBytes > MAX_UNCOMPRESSED) throw badRequest('压缩包解压后体积过大, 请分批导入');
    entries.push({ name: name.replace(/\\/g, '/'), data });
    if (entries.length >= MAX_ENTRIES) break;
  }
  return entries;
}

// ==================== front-matter ====================

function unquote(value) {
  const v = String(value || '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}

/** 只认 Obsidian 常用的扁平写法: key: value / key: [a, b] / key:\n  - a */
function parseSimpleYaml(block) {
  const attrs = {};
  let currentKey = null;
  for (const raw of String(block || '').split(/\r?\n/)) {
    if (!raw.trim() || /^\s*#/.test(raw)) continue;

    const listItem = raw.match(/^\s*-\s+(.*)$/);
    if (listItem && currentKey) {
      if (!Array.isArray(attrs[currentKey])) attrs[currentKey] = [];
      attrs[currentKey].push(unquote(listItem[1]));
      continue;
    }

    const kv = raw.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    currentKey = kv[1].trim();
    const value = kv[2].trim();
    if (!value) {
      attrs[currentKey] = [];
    } else if (value.startsWith('[') && value.endsWith(']')) {
      attrs[currentKey] = value.slice(1, -1).split(',').map(s => unquote(s)).filter(Boolean);
    } else {
      attrs[currentKey] = unquote(value);
    }
  }
  return attrs;
}

function parseFrontMatter(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  if (!src.startsWith('---')) return { attrs: {}, body: src };
  const m = src.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { attrs: {}, body: src };
  return { attrs: parseSimpleYaml(m[1]), body: src.slice(m[0].length) };
}

function toTagList(value) {
  if (!value) return [];
  const arr = Array.isArray(value) ? value : String(value).split(/[,，]/);
  const out = [];
  for (const item of arr) {
    const name = String(item || '').trim().replace(/^#/, '');
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= MAX_TAGS_PER_NOTE) break;
  }
  return out;
}

// ==================== 导入计划 ====================

function commonRoot(paths) {
  if (paths.length < 2) return '';
  const first = paths[0][0];
  if (!first) return '';
  return paths.every(segs => segs.length >= 2 && segs[0] === first) ? first : '';
}

function basenameOf(name) {
  const segs = String(name || '').split('/');
  return segs[segs.length - 1] || '';
}

function isImageName(name) {
  const ext = basenameOf(name).split('.').pop().toLowerCase();
  return IMAGE_EXTS.has(ext);
}

/**
 * 把 zip 条目 / 单文件整理成可执行的导入计划
 * 返回 { notes, images, skipped, root }
 */
function buildImportPlan(entries, options = {}) {
  const includeAttachments = options.attachments !== false;
  const mdFiles = [];
  const images = [];
  const skipped = [];

  for (const entry of entries || []) {
    const segs = String(entry.name || '').split('/').filter(seg => seg && seg !== '.' && seg !== '..');
    if (segs.length === 0) continue;
    if (segs.some(seg => SKIP_SEGMENTS.has(seg))) continue;
    const base = segs[segs.length - 1];
    if (!base || base.startsWith('.')) continue;

    const ext = (base.split('.').pop() || '').toLowerCase();
    if (MD_EXTS.has(ext)) {
      mdFiles.push({ segs, data: entry.data });
    } else if (includeAttachments && IMAGE_EXTS.has(ext)) {
      images.push({ segs, data: entry.data });
    }
  }

  if (mdFiles.length === 0 && !options.allowEmpty) {
    throw badRequest('没有找到 Markdown 文件（.md）');
  }

  // 整包是一个文件夹时 (Obsidian 导出的 vault), 去掉这层根目录, 免得所有分类都嵌在它下面
  // 混入 docx 时由调用方先算好根目录传进来, 保证两种文件落在同一层分类
  const root = options.root !== undefined
    ? options.root
    : commonRoot(mdFiles.map(f => f.segs));
  const strip = segs => (root ? segs.slice(1) : segs);

  const imageIndex = new Map(); // key → { segs, data }
  for (const img of images) {
    const segs = strip(img.segs);
    const full = segs.join('/').toLowerCase();
    const base = segs[segs.length - 1].toLowerCase();
    if (!imageIndex.has('path:' + full)) imageIndex.set('path:' + full, { segs, data: img.data });
    // Obsidian 的 ![[img.png]] 只写文件名, 用 basename 兜底
    if (!imageIndex.has('base:' + base)) imageIndex.set('base:' + base, { segs, data: img.data });
  }

  const notes = [];
  for (const file of mdFiles) {
    if (notes.length >= MAX_NOTES) {
      skipped.push({ name: file.segs.join('/'), reason: `超过单次 ${MAX_NOTES} 篇上限` });
      continue;
    }
    const rawName = file.segs[file.segs.length - 1];
    const { attrs, body } = parseFrontMatter(file.data.toString('utf8'));
    const folderPath = strip(file.segs).slice(0, -1).slice(0, MAX_CATEGORY_DEPTH);
    const title = String(attrs.title || rawName.replace(/\.(md|markdown)$/i, '')).trim().slice(0, 255);

    notes.push({
      title: title || '未命名',
      content: body,
      folderPath,
      tags: toTagList(attrs.tags),
      source: file.segs.join('/')
    });
  }

  return { notes, imageIndex, skipped, root, noteCount: mdFiles.length };
}

/** 解析正文里的附件引用: 先按"笔记所在目录 + 相对路径", 再按全文路径, 最后按文件名 */
function resolveImageRef(noteFolder, target, imageIndex) {
  const clean = String(target || '').trim().replace(/^<|>$/g, '');
  if (!clean || /^(https?:)?\/\//i.test(clean) || clean.startsWith('data:') || clean.startsWith('/uploads/')) return null;

  let path = clean.replace(/\\/g, '/').replace(/^\.\//, '');
  try {
    path = decodeURIComponent(path);
  } catch (e) { /* 保留原样 */ }

  const candidates = [];
  if (noteFolder && noteFolder.length > 0) {
    candidates.push('path:' + noteFolder.concat(path.split('/')).join('/').toLowerCase());
    // ../x.png 这种上跳一层的情况, 退化成按文件名找
  }
  candidates.push('path:' + path.replace(/^\/+/, '').toLowerCase());
  candidates.push('base:' + basenameOf(path).toLowerCase());

  for (const key of candidates) {
    const hit = imageIndex.get(key);
    if (hit) return { key: 'path:' + hit.segs.join('/').toLowerCase(), image: hit };
  }
  return null;
}

/**
 * 重写正文里的附件引用
 * getUrl(target) → 已经上传好的 /uploads/xxx 或 null
 */
function rewriteMarkdown(content, noteFolder, getUrl, isImageTarget) {
  let out = String(content || '');

  out = out.replace(WIKI_EMBED_RE, (match, targetRaw) => {
    const target = String(targetRaw || '').trim();
    const url = getUrl(target);
    if (url) return '![](' + url + ')';
    // ![[某篇笔记]] 是笔记嵌入, 我们没有 transclusion, 降级成普通 wiki 链接
    if (!isImageTarget(target)) return '[[' + target + ']]';
    return match;
  });

  out = out.replace(MD_IMAGE_RE, (match, alt, src) => {
    if (/^(https?:)?\/\//i.test(src) || src.startsWith('/uploads/') || src.startsWith('data:')) return match;
    const url = getUrl(src);
    return url ? '![' + alt + '](' + url + ')' : match;
  });

  return out;
}

// ==================== 落库 ====================

async function importBundle({ userId, files, prisma, saveAttachment, options = {} }) {
  const entries = [];
  const docxFiles = [];
  const skipped = [];

  for (const file of files || []) {
    const name = String(file.originalname || file.name || '');
    const lower = name.toLowerCase();
    // .docx 本身也是 zip(PK 魔数), 必须先按扩展名分流, 否则会被当成压缩包拆开
    if (lower.endsWith('.docx')) {
      if (!isZipBuffer(file.buffer)) {
        throw badRequest('「' + name + '」不是有效的 .docx 文件');
      }
      docxFiles.push({ name: name.replace(/\\/g, '/'), buffer: file.buffer });
      continue;
    }
    if (lower.endsWith('.docm')) {
      skipped.push({ name, reason: '不支持带宏的 .docm, 请另存为 .docx' });
      continue;
    }
    if (isZipBuffer(file.buffer)) {
      entries.push(...readZipEntries(file.buffer));
      continue;
    }
    if (lower.endsWith('.zip')) {
      // 扩展名是 zip 但魔数不对: 明确报错, 别让用户以为"里面没有 md"
      throw badRequest('「' + name + '」不是有效的 zip 文件');
    }
    if (MD_EXTS.has((name.split('.').pop() || '').toLowerCase())) {
      // 保留相对路径: 文件夹选择框 (webkitdirectory) 会带上 a/b.md, 用于还原分类层级
      entries.push({ name: name.replace(/\\/g, '/'), data: file.buffer });
      continue;
    }
    skipped.push({ name, reason: '只支持 .md / .docx / .zip' });
  }

  // 根目录要把 md 与 docx 的路径一起算, 否则同一批文件会掉到不同层级的分类里
  const allPaths = entries.map(e => String(e.name).split('/').filter(Boolean))
    .concat(docxFiles.map(f => f.name.split('/').filter(Boolean)));
  const root = commonRoot(allPaths);

  const plan = buildImportPlan(entries, {
    ...options,
    root,
    allowEmpty: docxFiles.length > 0
  });

  const summary = {
    notes: 0,
    categories: 0,
    tags: 0,
    attachments: 0,
    documents: 0,
    skipped: skipped.concat(plan.skipped),
    warnings: []
  };

  // ---- docx: 先纯转换成 md (图片留占位符, 等去重之后再决定传不传) ----
  if (docxFiles.length > 0) {
    const { docxToMarkdown, splitTitle } = require('./convert-office');
    for (const doc of docxFiles) {
      const segs = doc.name.split('/').filter(s => s && s !== '.' && s !== '..');
      if (segs.length === 0 || segs.some(s => SKIP_SEGMENTS.has(s))) continue;
      if (plan.notes.length >= MAX_NOTES) {
        summary.skipped.push({ name: doc.name, reason: `超过单次 ${MAX_NOTES} 篇上限` });
        continue;
      }
      const rel = root ? segs.slice(1) : segs;
      const folderPath = rel.slice(0, -1).slice(0, MAX_CATEGORY_DEPTH);
      const filename = rel[rel.length - 1].replace(/\.docx$/i, '');
      try {
        const parsed = await docxToMarkdown(doc.buffer);
        const { title, content } = splitTitle(parsed.markdown, filename);
        plan.notes.push({
          title,
          content,
          folderPath,
          tags: [],
          source: doc.name,
          fromDocx: true,
          docImages: parsed.images
        });
        if (parsed.warnings.length > 0) {
          summary.warnings.push(...parsed.warnings.map(w => `${doc.name}: ${w}`));
        }
      } catch (err) {
        summary.skipped.push({ name: doc.name, reason: err.message || 'docx 转换失败' });
      }
    }
  }

  if (plan.notes.length === 0) {
    throw badRequest('没有找到可导入的 .md / .docx 文件');
  }

  // ---- 分类树: 按路径逐层复用已存在的同名分类 ----
  const catIndex = new Map();
  const siblingCount = new Map();
  const existingCats = await prisma.category.findMany({
    where: { userId },
    select: { id: true, name: true, parentId: true }
  });
  for (const c of existingCats) {
    catIndex.set(`${c.parentId || 0}|${c.name}`, c.id);
    const k = c.parentId || 0;
    siblingCount.set(k, (siblingCount.get(k) || 0) + 1);
  }

  async function ensureCategory(pathSegs) {
    let parentId = null;
    for (const rawName of pathSegs) {
      const name = String(rawName || '').trim().slice(0, 100);
      if (!name) continue;
      const key = `${parentId || 0}|${name}`;
      if (catIndex.has(key)) {
        parentId = catIndex.get(key);
        continue;
      }
      const position = siblingCount.get(parentId || 0) || 0;
      const created = await prisma.category.create({
        data: { userId, name, parentId, position }
      });
      catIndex.set(key, created.id);
      siblingCount.set(parentId || 0, position + 1);
      summary.categories += 1;
      parentId = created.id;
    }
    return parentId;
  }

  // ---- 标签 ----
  const tagIndex = new Map();
  const existingTags = await prisma.tag.findMany({ where: { userId }, select: { id: true, name: true } });
  for (const t of existingTags) tagIndex.set(t.name, t.id);
  let tagTotal = existingTags.length;

  async function ensureTag(name) {
    const clean = String(name || '').trim().slice(0, 50);
    if (!clean) return null;
    if (tagIndex.has(clean)) return tagIndex.get(clean);
    if (tagTotal >= MAX_TAGS_PER_USER) {
      if (!summary.warnings.includes(`标签已达 ${MAX_TAGS_PER_USER} 个上限, 多余标签被忽略`)) {
        summary.warnings.push(`标签已达 ${MAX_TAGS_PER_USER} 个上限, 多余标签被忽略`);
      }
      return null;
    }
    const created = await prisma.tag.create({ data: { userId, name: clean } });
    tagIndex.set(clean, created.id);
    tagTotal += 1;
    summary.tags += 1;
    return created.id;
  }

  // ---- 笔记 ----
  // 判断"同名"用 (分类路径 + 标题): 不同文件夹下的同名笔记互不影响
  const skipDuplicates = options.skipDuplicates !== false;
  const existingKeys = new Set();
  if (skipDuplicates) {
    const pathById = new Map();
    for (const c of existingCats) pathById.set(c.id, { name: c.name, parentId: c.parentId });
    const pathOf = (id) => {
      const names = [];
      let cursor = id;
      let guard = 0;
      while (cursor && pathById.has(cursor) && guard < 20) {
        const node = pathById.get(cursor);
        names.unshift(node.name);
        cursor = node.parentId;
        guard += 1;
      }
      return names.join('/');
    };
    const existingNotes = await prisma.note.findMany({
      where: { userId },
      select: { title: true, categories: { select: { categoryId: true } } }
    });
    for (const note of existingNotes) {
      if (note.categories.length === 0) {
        existingKeys.add('|' + note.title);
        continue;
      }
      // 一篇笔记可能挂多个分类: 每个分类路径都登记一次, 避免漏判
      for (const c of note.categories) {
        existingKeys.add(pathOf(c.categoryId) + '|' + note.title);
      }
    }
  }

  // 同名笔记先剔掉, 免得附件白传一遍
  const notesToImport = [];
  for (const note of plan.notes) {
    const pathKey = note.folderPath.join('/');
    if (skipDuplicates && existingKeys.has(pathKey + '|' + note.title)) {
      summary.skipped.push({ name: note.source, reason: '同名笔记已存在' });
      continue;
    }
    notesToImport.push(note);
  }

  // ---- 附件: 只上传正文真的引用到的图 ----
  const urlByKey = new Map();
  const referenced = new Map(); // key → image
  for (const note of notesToImport) {
    rewriteMarkdown(note.content, note.folderPath, target => {
      const hit = resolveImageRef(note.folderPath, target, plan.imageIndex);
      if (!hit) return null;
      if (!referenced.has(hit.key)) {
        if (referenced.size >= MAX_ATTACHMENTS) {
          summary.warnings.push(`附件超过 ${MAX_ATTACHMENTS} 个上限, 其余保留原引用`);
          return null;
        }
        referenced.set(hit.key, hit.image);
      }
      // 第一遍只收集, 返回值这里不用
      return null;
    }, isImageName);
  }

  for (const [key, image] of referenced) {
    const meta = detectImageMeta(image.data);
    if (!meta) {
      summary.warnings.push('跳过无法识别的图片: ' + image.segs.join('/'));
      continue;
    }
    try {
      const saved = await saveAttachment(image.data, meta);
      urlByKey.set(key, saved.url);
      summary.attachments += 1;
    } catch (err) {
      summary.warnings.push(`附件未导入 (${image.segs.join('/')}): ${err.message}`);
    }
  }

  // docx 里的图片: 占位符替换成 /uploads 地址 (只处理真的进了正文的)
  if (notesToImport.some(note => note.docImages && note.docImages.length > 0)) {
    const { applyDocxImages } = require('./convert-office');
    for (const note of notesToImport) {
      if (!note.docImages || note.docImages.length === 0) continue;
      const filled = await applyDocxImages(note.content, note.docImages, saveAttachment);
      note.content = filled.content;
      summary.attachments += filled.attachments;
      if (filled.warnings.length > 0) summary.warnings.push(...filled.warnings);
    }
  }

  const maxPos = await prisma.note.aggregate({ where: { userId }, _max: { position: true } });
  let nextPosition = (maxPos._max.position ?? -1) + 1;

  for (const note of notesToImport) {
    const pathKey = note.folderPath.join('/');
    const categoryId = note.folderPath.length > 0 ? await ensureCategory(note.folderPath) : null;
    const tagIds = [];
    for (const name of note.tags) {
      const id = await ensureTag(name);
      if (id) tagIds.push(id);
    }
    const content = rewriteMarkdown(note.content, note.folderPath, target => {
      const hit = resolveImageRef(note.folderPath, target, plan.imageIndex);
      return hit ? (urlByKey.get(hit.key) || null) : null;
    }, isImageName);

    await prisma.note.create({
      data: {
        userId,
        title: note.title,
        content,
        position: nextPosition,
        categories: categoryId ? { create: [{ categoryId }] } : undefined,
        tags: tagIds.length > 0 ? { create: tagIds.map(tagId => ({ tagId })) } : undefined
      }
    });
    nextPosition += 1;
    summary.notes += 1;
    if (note.fromDocx) summary.documents += 1;
    // 同一次导入里重复出现的同名文件也只留一篇
    existingKeys.add(pathKey + '|' + note.title);
  }

  summary.root_stripped = plan.root || null;
  return summary;
}

module.exports = {
  // 纯函数 (单测用)
  readZipEntries,
  isZipBuffer,
  decodeZipName,
  parseFrontMatter,
  parseSimpleYaml,
  toTagList,
  buildImportPlan,
  resolveImageRef,
  rewriteMarkdown,
  // 主流程
  importBundle,
  // 常量
  MAX_NOTES,
  MAX_ATTACHMENTS,
  MAX_CATEGORY_DEPTH
};
