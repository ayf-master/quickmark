/**
 * Office 文档转 Markdown（第二期: .pptx）
 *
 * pptx 同样是 zip + OOXML, 但没有 mammoth 这类现成转换器, 于是自己按部件读:
 *   ppt/presentation.xml      幻灯片顺序 (sldIdLst → r:id)
 *   ppt/_rels/presentation.xml.rels   r:id → slides/slideN.xml
 *   ppt/slides/slideN.xml     每页的 sp(文本框) / graphicFrame(表格) / pic(图片)
 *   ppt/slides/_rels/slideN.xml.rels  r:embed → ../media/imageN.png, 以及备注页
 *
 * 输出一篇笔记, 每页一个 `## 第 N 页`, 页内保持「标题 → 正文/列表 → 表格 → 图片」的可读顺序。
 * 明确不做: 动画、切换效果、主题配色、SmartArt/图表 (只给 warning), 因为它们转成纯文本
 * 没有意义, 硬转反而丢信息。
 */
const { detectImageMeta } = require('./image-type');
const { badRequest } = require('./errors');
const { readZipEntries, entriesToMap } = require('./zip-reader');

const MAX_PPTX_BYTES = 30 * 1024 * 1024;
const MAX_SLIDES = 300;
const MAX_IMAGES = 200;
// 与 docx 共用同一套占位符, 落库前统一由 applyOfficeImages 替换成 /uploads 地址
const IMAGE_PLACEHOLDER = '__QM_OFFICE_IMG_';

// ==================== XML 小工具 ====================

function decodeXml(text) {
  return String(text || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch (e) { return m; }
    })
    .replace(/&#(\d+);/g, (m, dec) => {
      try { return String.fromCodePoint(Number(dec)); } catch (e) { return m; }
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** 取一个标签上的属性, 不依赖属性顺序 */
function attr(tag, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = String(tag || '').match(new RegExp(escaped + '\\s*=\\s*"([^"]*)"'));
  return m ? decodeXml(m[1]) : '';
}

function parseRelationships(xml) {
  const map = new Map();
  const re = /<Relationship\b[^>]*\/?>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const id = attr(m[0], 'Id');
    if (!id) continue;
    map.set(id, {
      type: attr(m[0], 'Type'),
      target: attr(m[0], 'Target'),
      mode: attr(m[0], 'TargetMode')
    });
  }
  return map;
}

/** 把 rels 里的相对 Target 解析成包内绝对路径 (ppt/slides/../media/x.png → ppt/media/x.png) */
function resolvePartPath(baseDir, target) {
  const raw = String(target || '');
  if (!raw) return '';
  if (raw.startsWith('/')) return raw.slice(1);
  const stack = baseDir.split('/').filter(Boolean);
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') stack.pop();
    else stack.push(seg);
  }
  return stack.join('/');
}

function dirOf(partPath) {
  const idx = partPath.lastIndexOf('/');
  return idx < 0 ? '' : partPath.slice(0, idx);
}

// ==================== 文本抽取 ====================

/** 段落内所有 a:t 拼起来; fld(页码域) 占位符与换行做温和处理 */
function paragraphText(xml) {
  const cleaned = String(xml || '')
    .replace(/<a:fld\b[\s\S]*?<\/a:fld>/g, '')
    .replace(/<a:br\b[^>]*\/?>/g, ' ')
    .replace(/<a:tab\b[^>]*\/?>/g, ' ');
  let out = '';
  const re = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
  let m;
  while ((m = re.exec(cleaned))) out += decodeXml(m[1]);
  return out.replace(/\s+/g, ' ').trim();
}

function paragraphsOf(xml) {
  const out = [];
  const re = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    out.push({ inner: m[1], text: paragraphText(m[1]) });
  }
  return out;
}

/** 标题占位符里的第一段当页标题, 剩下的并回正文 */
function splitTitleParagraphs(paragraphs) {
  const idx = paragraphs.findIndex(p => p.text);
  if (idx < 0) return { title: '', rest: [] };
  const title = paragraphs[idx].text;
  return { title, rest: paragraphs.slice(idx + 1).filter(p => p.text) };
}

function bulletLevel(inner) {
  const pPr = (inner.match(/<a:pPr\b[^>]*>/) || [''])[0];
  const lvl = pPr.match(/\blvl="(\d+)"/);
  return lvl ? Math.min(Number(lvl[1]), 5) : 0;
}

/**
 * 段落 → 列表/正文。PowerPoint 的项目符号常定义在母版里, 幻灯片上只留 `lvl`;
 * 所以「有 lvl / 有 buChar / 是正文占位符」都当列表项, 显式 buNone 才当正文。
 */
function paragraphsToMarkdown(paragraphs, { isBody }) {
  const lines = [];
  for (const p of paragraphs) {
    if (!p.text) continue;
    const noBullet = /<a:buNone\b/.test(p.inner);
    const hasBullet = /<a:bu(?:Char|AutoNum|Blip)\b/.test(p.inner);
    const hasLevel = /<a:pPr\b[^>]*\blvl="\d+"/.test(p.inner);
    const bullet = !noBullet && (hasBullet || hasLevel || isBody);
    if (bullet) {
      lines.push('  '.repeat(bulletLevel(p.inner)) + '- ' + p.text);
    } else {
      if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
      lines.push(p.text);
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ==================== 形状 / 表格 / 图片 ====================

function placeholderType(block) {
  const ph = block.match(/<p:ph\b[^>]*\/?>/);
  return ph ? attr(ph[0], 'type') : '';
}

function isTitlePlaceholder(block) {
  const type = placeholderType(block);
  return type === 'title' || type === 'ctrTitle';
}

function isBodyPlaceholder(block) {
  const type = placeholderType(block);
  // 没写 type 的 ph 默认就是 body
  return type === 'body' || type === 'obj' || (block.includes('<p:ph') && !type);
}

function tableToMarkdown(tableXml) {
  const rows = [];
  const rowRe = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g;
  let rm;
  while ((rm = rowRe.exec(tableXml))) {
    const cells = [];
    const cellRe = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g;
    let cm;
    while ((cm = cellRe.exec(rm[1]))) {
      const texts = paragraphsOf(cm[1]).map(p => p.text).filter(Boolean);
      // 单元格里的换行会让 md 表格错行, 用空格合并, 竖线转义
      cells.push(texts.join(' ').replace(/\|/g, '\\|'));
    }
    if (cells.length > 0) rows.push(cells);
  }
  if (rows.length === 0) return '';

  const width = Math.max(...rows.map(r => r.length));
  const pad = row => {
    const copy = row.slice();
    while (copy.length < width) copy.push('');
    return copy;
  };
  const lines = [];
  lines.push('| ' + pad(rows[0]).join(' | ') + ' |');
  lines.push('| ' + new Array(width).fill('---').join(' | ') + ' |');
  for (let i = 1; i < rows.length; i += 1) {
    lines.push('| ' + pad(rows[i]).join(' | ') + ' |');
  }
  return lines.join('\n');
}

// ==================== 主流程 ====================

/**
 * @returns {{ markdown: string, images: Array<{buffer: Buffer, meta: object}>, warnings: string[], slides: number }}
 */
function pptxToMarkdown(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw badRequest('pptx 文件为空');
  if (buffer.length > MAX_PPTX_BYTES) {
    throw badRequest(`单个 pptx 不能超过 ${Math.round(MAX_PPTX_BYTES / 1024 / 1024)} MB`);
  }
  if (!(buffer[0] === 0x50 && buffer[1] === 0x4b)) {
    throw badRequest('不是有效的 .pptx 文件（PowerPoint 97-2003 的 .ppt 请先另存为 .pptx）');
  }

  const parts = entriesToMap(readZipEntries(buffer));
  if (!parts.has('ppt/presentation.xml')) {
    throw badRequest('不是有效的 .pptx 文件（缺少 ppt/presentation.xml）');
  }

  const warnings = [];
  const images = [];
  const imageSeqByPath = new Map();
  let imageSeq = 0;

  // 页序: sldIdLst 里的 r:id → rels 的 Target; 拿不到就按文件名数字排
  const presentationXml = parts.get('ppt/presentation.xml').toString('utf8');
  const presRels = parseRelationships(
    (parts.get('ppt/_rels/presentation.xml.rels') || Buffer.from('')).toString('utf8')
  );
  const slidePaths = [];
  const sldRe = /<p:sldId\b[^>]*\/?>/g;
  let sm;
  while ((sm = sldRe.exec(presentationXml))) {
    const rid = attr(sm[0], 'r:id');
    const rel = presRels.get(rid);
    if (!rel || rel.mode === 'External') continue;
    const path = resolvePartPath('ppt', rel.target);
    if (path && parts.has(path)) slidePaths.push(path);
  }
  if (slidePaths.length === 0) {
    const fallback = [...parts.keys()]
      .filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
    slidePaths.push(...fallback);
  }
  if (slidePaths.length === 0) throw badRequest('pptx 里没有找到任何幻灯片');

  const sections = [];
  const total = Math.min(slidePaths.length, MAX_SLIDES);
  if (slidePaths.length > MAX_SLIDES) {
    warnings.push(`幻灯片超过 ${MAX_SLIDES} 页, 只转换前 ${MAX_SLIDES} 页`);
  }

  for (let i = 0; i < total; i += 1) {
    const slidePath = slidePaths[i];
    const xml = parts.get(slidePath).toString('utf8');
    const relsPath = dirOf(slidePath) + '/_rels/' + slidePath.split('/').pop() + '.rels';
    const rels = parseRelationships((parts.get(relsPath) || Buffer.from('')).toString('utf8'));
    const pageNo = i + 1;

    const blocks = [];
    let slideTitle = '';
    let hasChart = false;

    // 按文档顺序扫 sp / pic / graphicFrame; 组形状里的 sp 也会被扫到, 顺序可能略微交错
    const blockRe = /<(p:sp|p:pic|p:graphicFrame)\b[^>]*>([\s\S]*?)<\/\1>/g;
    let bm;
    while ((bm = blockRe.exec(xml))) {
      const kind = bm[1];
      const inner = bm[2];

      if (kind === 'p:sp') {
        const paragraphs = paragraphsOf(inner);
        if (paragraphs.length === 0) continue;
        if (isTitlePlaceholder(inner) && !slideTitle) {
          const { title, rest } = splitTitleParagraphs(paragraphs);
          slideTitle = title;
          if (rest.length > 0) {
            const body = paragraphsToMarkdown(rest, { isBody: isBodyPlaceholder(inner) });
            // 标题被抽走后, 剩下的段落仍是正文, 但不再带项目符号
            if (body) blocks.push(body.replace(/^(?: {2})*- /gm, ''));
          }
          continue;
        }
        const body = paragraphsToMarkdown(paragraphs, { isBody: isBodyPlaceholder(inner) });
        if (body) blocks.push(body);
        continue;
      }

      if (kind === 'p:graphicFrame') {
        if (inner.includes('<a:tbl')) {
          const tbl = inner.match(/<a:tbl\b[\s\S]*<\/a:tbl>/);
          const md = tbl ? tableToMarkdown(tbl[0]) : '';
          if (md) blocks.push(md);
          continue;
        }
        if (/\/chart"?/.test(inner) || inner.includes('<c:chart')) hasChart = true;
        if (inner.includes('<dgm:') || inner.includes('diagram')) hasChart = true;
        continue;
      }

      // p:pic
      const blip = inner.match(/<a:blip\b[^>]*\/?>/);
      if (!blip) continue;
      const embed = attr(blip[0], 'r:embed');
      const link = attr(blip[0], 'r:link');
      if (!embed) {
        if (link) warnings.push(`第 ${pageNo} 页有外链图片, 未导入`);
        continue;
      }
      const rel = rels.get(embed);
      if (!rel || rel.mode === 'External') continue;
      const mediaPath = resolvePartPath(dirOf(slidePath), rel.target);
      const data = parts.get(mediaPath);
      if (!data) continue;

      if (imageSeqByPath.has(mediaPath)) {
        blocks.push(`![](${IMAGE_PLACEHOLDER}${imageSeqByPath.get(mediaPath)}__)`);
        continue;
      }
      if (images.length >= MAX_IMAGES) {
        warnings.push(`第 ${pageNo} 页图片超过 ${MAX_IMAGES} 张上限, 其余忽略`);
        continue;
      }
      const meta = detectImageMeta(data);
      if (!meta) {
        const ext = mediaPath.split('.').pop().toUpperCase();
        warnings.push(`第 ${pageNo} 页有 ${ext} 图片, 浏览器不支持该格式, 未导入`);
        continue;
      }
      imageSeq += 1;
      images.push({ buffer: data, meta });
      imageSeqByPath.set(mediaPath, imageSeq);
      blocks.push(`![](${IMAGE_PLACEHOLDER}${imageSeq}__)`);
    }

    // 演讲者备注: 单独取 notesSlide, 正文里以引用块保留
    let notes = '';
    for (const rel of rels.values()) {
      if (!/\/notesSlide$/.test(rel.type || '')) continue;
      const notesPath = resolvePartPath(dirOf(slidePath), rel.target);
      const notesXml = parts.get(notesPath);
      if (!notesXml) continue;
      const text = paragraphsOf(notesXml.toString('utf8'))
        .map(p => p.text)
        .filter(Boolean)
        .filter(t => !/^\d+$/.test(t)) // 备注页里的页码
        .join('\n');
      if (text) notes = text;
      break;
    }

    if (hasChart) warnings.push(`第 ${pageNo} 页含图表或 SmartArt, 未转换`);

    const body = blocks.filter(Boolean).join('\n\n').trim();
    if (!body && !notes && !slideTitle) continue; // 空白页跳过, 页码保持真实

    const heading = slideTitle ? `## 第 ${pageNo} 页 · ${slideTitle}` : `## 第 ${pageNo} 页`;
    let section = heading;
    if (body) section += '\n\n' + body;
    if (notes) {
      const quoted = notes.split('\n').map(line => '> ' + line).join('\n');
      section += '\n\n> **备注**\n' + quoted;
    }
    sections.push(section);
  }

  const markdown = sections.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  return { markdown, images, warnings, slides: sections.length };
}

module.exports = {
  pptxToMarkdown,
  // 单测用
  decodeXml,
  parseRelationships,
  resolvePartPath,
  tableToMarkdown,
  paragraphsToMarkdown,
  IMAGE_PLACEHOLDER,
  MAX_PPTX_BYTES
};
