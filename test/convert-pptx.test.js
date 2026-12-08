import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  pptxToMarkdown,
  decodeXml,
  parseRelationships,
  resolvePartPath,
  tableToMarkdown,
  paragraphsToMarkdown
} = require('../prisma/convert-pptx.js');
const {
  buildImportPlan,
  importBundle
} = require('../prisma/import-markdown.js');

const here = path.dirname(fileURLToPath(import.meta.url));
let cache = null;
function samplePptx() {
  if (!cache) cache = fs.readFileSync(path.join(here, 'fixtures', 'sample.pptx'));
  return cache;
}

describe('pptx → Markdown', () => {
  it('页序按 presentation.xml 的 sldIdLst, 不按文件名', () => {
    const { markdown, slides } = pptxToMarkdown(samplePptx());
    // 封面是 slide1.xml(第 1 页), 正文是 slide2.xml(第 3 页); 空白 slide3 被跳过
    expect(markdown).toContain('## 第 1 页 · 产品规划');
    expect(markdown).toContain('## 第 3 页 · 路线图');
    expect(markdown).not.toContain('## 第 2 页');
    expect(markdown.indexOf('产品规划')).toBeLessThan(markdown.indexOf('路线图'));
    expect(slides).toBe(2);
  });

  it('标题占位符与两级项目符号', () => {
    const { markdown } = pptxToMarkdown(samplePptx());
    expect(markdown).toContain('- 一期：Word 导入');
    expect(markdown).toContain('  - 复用 zip 解包');
    expect(markdown).toContain('- 二期：PPT 导入');
  });

  it('表格转成 Markdown 表格, 首行当表头', () => {
    const { markdown } = pptxToMarkdown(samplePptx());
    expect(markdown).toContain('| 阶段 | 时间 |');
    expect(markdown).toContain('| --- | --- |');
    expect(markdown).toContain('| 二期 | Q2 / Q3 |');
  });

  it('图片只收集不落盘, 正文留占位符', () => {
    const { markdown, images } = pptxToMarkdown(samplePptx());
    expect(markdown).toContain('![](__QM_OFFICE_IMG_1__)');
    expect(images).toHaveLength(1);
    expect(images[0].meta.ext).toBe('.png');
    expect(Buffer.isBuffer(images[0].buffer)).toBe(true);
  });

  it('演讲者备注转成引用块, 页码域不混进来', () => {
    const { markdown } = pptxToMarkdown(samplePptx());
    expect(markdown).toContain('> **备注**');
    expect(markdown).toContain('> 开场先讲整体节奏');
    expect(markdown).toContain('> 强调一期的交付边界');
    expect(markdown).not.toMatch(/>\s*1\s*$/m);
  });

  it('图表给 warning, 空白页直接跳过', () => {
    const { warnings } = pptxToMarkdown(samplePptx());
    expect(warnings.join('\n')).toMatch(/第 3 页含图表/);
    expect(warnings.join('\n')).not.toContain('第 2 页');
  });

  it('非 zip 内容给出明确错误', () => {
    expect(() => pptxToMarkdown(Buffer.from('not a zip'))).toThrow(/不是有效的 \.pptx/);
  });

  it('缺少 presentation.xml 时明确报错', () => {
    const zlib = require('node:zlib');
    // 只造一个 zip 魔数正确但没有 presentation.xml 的包
    const name = Buffer.from('hello.txt');
    const raw = Buffer.from('hi');
    const body = zlib.deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(zlib.crc32(raw), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(zlib.crc32(raw), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(central.length + name.length, 12);
    eocd.writeUInt32LE(local.length + name.length + body.length, 16);
    const zip = Buffer.concat([local, name, body, central, name, eocd]);

    expect(() => pptxToMarkdown(zip)).toThrow(/presentation\.xml/);
  });
});

describe('pptx 解析小工具', () => {
  it('解析 rels 且不依赖属性顺序', () => {
    const map = parseRelationships(
      '<Relationships><Relationship Target="slides/slide1.xml" Id="rId2" Type="x/slide"/></Relationships>'
    );
    expect(map.get('rId2').target).toBe('slides/slide1.xml');
  });

  it('相对路径按 .. 上跳解析', () => {
    expect(resolvePartPath('ppt/slides', '../media/a.png')).toBe('ppt/media/a.png');
    expect(resolvePartPath('ppt', 'slides/slide1.xml')).toBe('ppt/slides/slide1.xml');
    expect(resolvePartPath('ppt', '/ppt/slides/slide1.xml')).toBe('ppt/slides/slide1.xml');
  });

  it('XML 实体解码', () => {
    expect(decodeXml('a &amp; b &lt;c&gt; &#65; &#x4E2D;')).toBe('a & b <c> A 中');
  });

  it('表格补齐不等长的行并转义竖线', () => {
    const md = tableToMarkdown(
      '<a:tbl><a:tr><a:tc><a:p><a:r><a:t>a</a:t></a:r></a:p></a:tc></a:tr>'
      + '<a:tr><a:tc><a:p><a:r><a:t>b|c</a:t></a:r></a:p></a:tc>'
      + '<a:tc><a:p><a:r><a:t>d</a:t></a:r></a:p></a:tc></a:tr></a:tbl>'
    );
    expect(md).toBe('| a |  |\n| --- | --- |\n| b\\|c | d |');
  });

  it('buNone 的段落当正文, 正文占位符默认当列表', () => {
    const asBody = paragraphsToMarkdown([
      { inner: '<a:pPr lvl="0"/>', text: '一' },
      { inner: '<a:pPr lvl="1"/>', text: '二' }
    ], { isBody: true });
    expect(asBody).toBe('- 一\n  - 二');

    const plain = paragraphsToMarkdown([
      { inner: '<a:pPr><a:buNone/></a:pPr>', text: '普通段落' }
    ], { isBody: true });
    expect(plain).toBe('普通段落');
  });
});

describe('importBundle - pptx 分流', () => {
  function createFakePrisma() {
    const state = { notes: [], categories: [], tags: [] };
    let autoId = 1;
    return {
      state,
      category: {
        findMany: async () => state.categories,
        create: async ({ data }) => {
          const row = { id: 'c' + autoId++, ...data };
          state.categories.push(row);
          return row;
        }
      },
      tag: {
        findMany: async () => state.tags,
        create: async ({ data }) => {
          const row = { id: 't' + autoId++, ...data };
          state.tags.push(row);
          return row;
        }
      },
      note: {
        findMany: async () => state.notes,
        aggregate: async () => ({ _max: { position: null } }),
        create: async ({ data }) => {
          const row = {
            id: 'n' + autoId++,
            ...data,
            categories: (data.categories && data.categories.create) || []
          };
          state.notes.push(row);
          return row;
        }
      }
    };
  }

  it('.pptx 转成一篇笔记, 图片占位符替换成 /uploads', async () => {
    const prisma = createFakePrisma();
    const summary = await importBundle({
      userId: 1,
      prisma,
      files: [{ originalname: '产品规划.pptx', buffer: samplePptx() }],
      saveAttachment: async (buffer, meta) => ({ url: '/uploads/ppt-img' + meta.ext }),
      options: { attachments: true, skipDuplicates: true }
    });

    expect(summary.notes).toBe(1);
    expect(summary.documents).toBe(1);
    expect(summary.attachments).toBe(1);
    expect(prisma.state.notes[0].title).toBe('产品规划');
    expect(prisma.state.notes[0].content).toContain('## 第 1 页 · 产品规划');
    expect(prisma.state.notes[0].content).toContain('![](/uploads/ppt-img.png)');
    expect(prisma.state.notes[0].content).not.toContain('__QM_OFFICE_IMG_');
  });

  it('.ppt 老格式被跳过并给出另存提示', async () => {
    const summary = await importBundle({
      userId: 1,
      prisma: createFakePrisma(),
      files: [
        { originalname: '旧课件.ppt', buffer: Buffer.from('x') },
        { originalname: '正常.pptx', buffer: samplePptx() }
      ],
      saveAttachment: async () => ({ url: '/uploads/a.png' }),
      options: {}
    });
    expect(summary.skipped.some(s => /另存为 \.docx \/ \.pptx/.test(s.reason))).toBe(true);
    expect(summary.notes).toBe(1);
  });
});

describe('markdown 导入计划不受 Office 分流影响', () => {
  it('纯 md 仍按原逻辑建计划', () => {
    const plan = buildImportPlan([
      { name: '项目/a.md', data: Buffer.from('---\ntitle: A\n---\n正文') }
    ]);
    expect(plan.notes).toHaveLength(1);
    expect(plan.notes[0].title).toBe('A');
  });
});
