/**
 * Office 文档转 Markdown（第一期: 仅 .docx）
 *
 * 思路: docx 是 zip + OOXML, 用 mammoth 把 OOXML 转成语义 HTML (标题/列表/表格/图片),
 * 再用 turndown 转 Markdown。图片不落 data URI, 而是先挂占位符, 上传后替换成
 * /uploads/xxx, 这样笔记正文里不会塞进几 MB 的 base64。
 *
 * 明确不做: 文本框/分栏/艺术字/图表/SmartArt (OOXML 里是 floating shape, 解析出来
 * 也只是碎片), 公式 (OMML 会丢, 需要公式请走 Pandoc 路线)。
 */
const mammoth = require('mammoth');
const TurndownService = require('turndown');
const { gfm } = require('turndown-plugin-gfm');
const { detectImageMeta } = require('./image-type');
const { badRequest } = require('./errors');

const MAX_DOCX_BYTES = 20 * 1024 * 1024;
// docx / pptx 共用同一个占位符, 落库前统一由 applyOfficeImages 替换
const IMAGE_PLACEHOLDER = '__QM_OFFICE_IMG_';
const PNG_PLACEHOLDER = IMAGE_PLACEHOLDER; // 兼容旧命名

function createTurndown() {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*'
  });
  td.use(gfm);
  // 表格单元格里常包一层 <p>, turndown 会把换行原样塞进单元格, 导致 md 表格错行
  td.addRule('plainTableCell', {
    filter: node => node.nodeName === 'P' && node.parentNode
      && (node.parentNode.nodeName === 'TD' || node.parentNode.nodeName === 'TH'),
    replacement: content => content.trim()
  });
  return td;
}

/** 中文版 Word 的标题样式名是「标题 1」, 默认 styleMap 只认 heading 1 */
const STYLE_MAP = [
  "p[style-name='标题 1'] => h1:fresh",
  "p[style-name='标题 2'] => h2:fresh",
  "p[style-name='标题 3'] => h3:fresh",
  "p[style-name='标题 4'] => h4:fresh",
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Subtitle'] => p"
];

/**
 * docx buffer → { markdown, images: [{ buffer, meta }], warnings }
 * 图片只收集不落地, 由调用方决定是否/如何上传。
 */
async function docxToMarkdown(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw badRequest('docx 文件为空');
  if (buffer.length > MAX_DOCX_BYTES) {
    throw badRequest(`单个 docx 不能超过 ${Math.round(MAX_DOCX_BYTES / 1024 / 1024)} MB`);
  }
  // .docx 的魔数是 zip 的 PK\x03\x04, 不是 zip 说明文件损坏或被改名
  if (!(buffer[0] === 0x50 && buffer[1] === 0x4b)) {
    throw badRequest('不是有效的 .docx 文件（Word 97-2003 的 .doc 请先另存为 .docx）');
  }

  const images = [];
  const warnings = [];
  let imageSeq = 0;

  const result = await mammoth.convertToHtml({ buffer }, {
    styleMap: STYLE_MAP,
    convertImage: mammoth.images.imgElement(async (image) => {
      const data = await image.read();
      const meta = detectImageMeta(data);
      if (!meta) {
        warnings.push('跳过不受支持的图片格式: ' + (image.contentType || '未知'));
        return { src: '' };
      }
      if (images.length >= 200) return { src: '' };
      imageSeq += 1;
      images.push({ buffer: data, meta });
      // 占位符必须能在 md 文本里被精确定位, 且不含会被转义的字符
      return { src: PNG_PLACEHOLDER + imageSeq + '__' };
    })
  });

  for (const msg of result.messages || []) {
    // 常见的是 "An unrecognised element was ignored", 对结果无害, 只留前几条提示
    if (msg.type === 'warning' && warnings.length < 5) {
      warnings.push(msg.message);
    }
  }

  let html = result.value || '';
  // 单元格里的段落会引入空行, 表格内的 <p> 直接去掉
  html = html.replace(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g, (cell) => cell.replace(/<\/?p[^>]*>/g, ''));
  // turndown 的 gfm 表格规则只认"首行是 th"的表; mammoth 全部输出 td,
  // 这里把首行升级成 th（有合并单元格的表保持 HTML, 交给渲染层处理）
  html = html.replace(/<table[\s\S]*?<\/table>/g, (table) => {
    if (/colspan|rowspan/i.test(table)) return table;
    let first = true;
    return table.replace(/<tr>([\s\S]*?)<\/tr>/g, (row) => {
      if (!first) return row;
      first = false;
      return row.replace(/<td>/g, '<th>').replace(/<\/td>/g, '</th>');
    });
  });

  let markdown = createTurndown().turndown(html);
  markdown = markdown.replace(/\n{3,}/g, '\n\n').trim();

  return { markdown, images, warnings };
}

/**
 * 把占位符换成真实 URL（只处理正文里真的出现过的图）
 * saveAttachment(buffer, meta) → { url }
 */
async function applyOfficeImages(markdown, images, saveAttachment) {
  let content = markdown;
  let uploaded = 0;
  const warnings = [];

  for (let i = 0; i < images.length; i += 1) {
    const placeholder = PNG_PLACEHOLDER + (i + 1) + '__';
    if (!content.includes(placeholder)) continue; // 图没进正文, 不占配额
    try {
      const saved = await saveAttachment(images[i].buffer, images[i].meta);
      content = content.split(placeholder).join(saved.url);
      uploaded += 1;
    } catch (err) {
      warnings.push('图片未导入: ' + err.message);
      content = content.split(placeholder).join('');
    }
  }
  // 兜底: 任何残留占位符都清掉, 别让正文里出现 __QM_OFFICE_IMG_1__
  content = content.replace(new RegExp(PNG_PLACEHOLDER + '\\d+__', 'g'), '').trim();
  return { content, attachments: uploaded, warnings };
}

/** 标题取正文首个 H1, 没有就用文件名; 若标题与首个 H1 相同, 正文里去掉这行避免重复 */
function splitTitle(markdown, fallbackTitle) {
  const match = markdown.match(/^#\s+(.+?)\s*\n+/);
  const heading = match ? match[1].trim() : '';
  const title = String(fallbackTitle || heading || '未命名').slice(0, 255);
  const content = (match && heading === title) ? markdown.slice(match[0].length) : markdown;
  return { title, content: content.trim() };
}

/** 一步到位: 转 md + 传图。importBundle 里用的是上面两个分步函数, 这里给脚本/测试用 */
async function convertDocx(buffer, { saveAttachment, title } = {}) {
  const parsed = await docxToMarkdown(buffer);
  const filled = await applyOfficeImages(parsed.markdown, parsed.images, saveAttachment || (async () => ({ url: '' })));
  const final = splitTitle(filled.content || parsed.markdown, title);
  return {
    title: final.title,
    content: final.content,
    attachments: filled.attachments,
    warnings: parsed.warnings.concat(filled.warnings)
  };
}

module.exports = {
  docxToMarkdown,
  applyOfficeImages,
  applyDocxImages: applyOfficeImages, // 兼容旧调用
  splitTitle,
  convertDocx,
  createTurndown,
  MAX_DOCX_BYTES,
  IMAGE_PLACEHOLDER,
  PNG_PLACEHOLDER
};
