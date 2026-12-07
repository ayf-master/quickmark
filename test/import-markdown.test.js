import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

// 该模块是后端 CommonJS, 用 createRequire 直接加载, 避免 Vite 的 CJS→ESM 转换差异
const require = createRequire(import.meta.url);
const {
  readZipEntries,
  parseFrontMatter,
  parseSimpleYaml,
  toTagList,
  buildImportPlan,
  resolveImageRef,
  rewriteMarkdown,
  importBundle
} = require('../prisma/import-markdown.js');

let docxCache = null;
function sampleDocx() {
  if (!docxCache) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    docxCache = fs.readFileSync(path.join(here, 'fixtures', 'sample-cn.docx'));
  }
  return docxCache;
}

// 手搓一个最小 zip: 校验读的是中央目录而不是靠猜偏移
// flags 默认 0x800 (声明 UTF-8); nameBytes 可传入 GBK 原始字节, 模拟 Windows 资源管理器压缩
function buildZip(files, { utf8Flag = 0x800 } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const file of files) {
    const name = file.nameBytes || Buffer.from(file.name, 'utf8');
    const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const deflate = file.deflate !== false;
    const body = deflate ? zlib.deflateRawSync(raw) : raw;
    const method = deflate ? 8 : 0;
    const crc = zlib.crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(utf8Flag, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(utf8Flag, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + body.length;
  }

  const localPart = Buffer.concat(locals);
  const centralPart = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralPart.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);

  return Buffer.concat([localPart, centralPart, eocd]);
}

describe('zip 解包', () => {
  it('deflate 与 stored 两种条目都能还原内容', () => {
    const zip = buildZip([
      { name: 'vault/笔记.md', data: '# 标题\n正文', deflate: true },
      { name: 'vault/raw.md', data: '原样', deflate: false }
    ]);
    const entries = readZipEntries(zip);
    expect(entries.map(e => e.name)).toEqual(['vault/笔记.md', 'vault/raw.md']);
    expect(entries[0].data.toString('utf8')).toBe('# 标题\n正文');
    expect(entries[1].data.toString('utf8')).toBe('原样');
  });

  it('目录项被跳过', () => {
    const zip = buildZip([{ name: 'vault/', data: '' }]);
    expect(readZipEntries(zip)).toHaveLength(0);
  });

  it('未声明 UTF-8 的 GBK 文件名能正确还原', () => {
    // Windows 资源管理器"发送到 → 压缩文件夹"就是这种: 名字是本地代码页, 且不置 UTF-8 标志
    const gbkName = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x2f, 0x61, 0x2e, 0x6d, 0x64]); // 中文/a.md
    const zip = buildZip([{ nameBytes: gbkName, data: '内容' }], { utf8Flag: 0 });
    const entries = readZipEntries(zip);
    expect(entries[0].name).toBe('中文/a.md');
  });

  it('不是 zip 时给出 400 级错误', () => {
    const err = (() => {
      try { readZipEntries(Buffer.from('not a zip at all')); } catch (e) { return e; }
      return null;
    })();
    expect(err).toBeTruthy();
    expect(err.statusCode).toBe(400);
  });
});

describe('front-matter', () => {
  it('解析标题与行内数组标签', () => {
    const { attrs, body } = parseFrontMatter('---\ntitle: 我的笔记\ntags: [前端, 笔记]\n---\n正文第一行');
    expect(attrs.title).toBe('我的笔记');
    expect(attrs.tags).toEqual(['前端', '笔记']);
    expect(body).toBe('正文第一行');
  });

  it('解析 YAML 列表写法的标签', () => {
    const { attrs } = parseFrontMatter('---\ntags:\n  - 读书\n  - "#学习"\n---\n内容');
    expect(attrs.tags).toEqual(['读书', '#学习']);
  });

  it('没有 front-matter 时原样返回', () => {
    const src = '# 标题\n\n---\n\n分隔线之后';
    const { attrs, body } = parseFrontMatter(src);
    expect(attrs).toEqual({});
    expect(body).toBe(src);
  });

  it('只有开头 --- 没有闭合时不吞正文', () => {
    const src = '---\nthis is not yaml\n\n正文';
    expect(parseFrontMatter(src).body).toBe(src);
  });

  it('parseSimpleYaml 忽略注释与空行', () => {
    expect(parseSimpleYaml('# 注释\n\nkey: value\nempty:\n  - a\n')).toEqual({
      key: 'value',
      empty: ['a']
    });
  });
});

describe('标签规整', () => {
  it('去重、去 # 前缀、支持中文逗号', () => {
    expect(toTagList('前端, #前端，笔记')).toEqual(['前端', '笔记']);
  });

  it('数组输入可直接用', () => {
    expect(toTagList(['a', 'a', ' b '])).toEqual(['a', 'b']);
  });
});

describe('导入计划', () => {
  const entries = [
    { name: '我的库/项目/设计.md', data: Buffer.from('# 设计\n\n![[架构.png]]') },
    { name: '我的库/项目/图片/架构.png', data: Buffer.from('fake-png') },
    { name: '我的库/日记/2026-12-07.md', data: Buffer.from('今天做了导入') },
    { name: '我的库/.obsidian/app.json', data: Buffer.from('{}') },
    { name: '我的库/README.txt', data: Buffer.from('忽略我') }
  ];

  it('去掉公共根目录后, 文件夹变成分类路径', () => {
    const plan = buildImportPlan(entries);
    expect(plan.root).toBe('我的库');
    const design = plan.notes.find(n => n.title === '设计');
    expect(design.folderPath).toEqual(['项目']);
    const diary = plan.notes.find(n => n.title === '2026-12-07');
    expect(diary.folderPath).toEqual(['日记']);
    expect(plan.notes).toHaveLength(2);
  });

  it('跳过 .obsidian 与非 md/图片文件', () => {
    const plan = buildImportPlan(entries);
    expect(plan.notes.map(n => n.source)).not.toContain('我的库/.obsidian/app.json');
    expect(plan.notes).toHaveLength(2);
  });

  it('front-matter 的 tags 进入计划', () => {
    const plan = buildImportPlan([{
      name: '库/a.md',
      data: Buffer.from('---\ntitle: 带标签\ntags: [x, y]\n---\n正文')
    }]);
    expect(plan.notes[0].title).toBe('带标签');
    expect(plan.notes[0].tags).toEqual(['x', 'y']);
  });

  it('没有 md 时抛 400', () => {
    const err = (() => {
      try { buildImportPlan([{ name: 'a.txt', data: Buffer.from('x') }]); } catch (e) { return e; }
      return null;
    })();
    expect(err.statusCode).toBe(400);
  });
});

describe('附件引用重写', () => {
  const imageIndex = new Map([
    ['base:架构.png', { segs: ['项目', '图片', '架构.png'], data: Buffer.from('x') }],
    ['path:项目/图片/架构.png', { segs: ['项目', '图片', '架构.png'], data: Buffer.from('x') }]
  ]);

  it('Obsidian 嵌入语法换成 /uploads 地址', () => {
    const out = rewriteMarkdown('![[架构.png]]', ['项目'], target => {
      const hit = resolveImageRef(['项目'], target, imageIndex);
      return hit ? '/uploads/abc.png' : null;
    }, () => true);
    expect(out).toBe('![](/uploads/abc.png)');
  });

  it('带尺寸的嵌入会丢掉尺寸, 只保留链接', () => {
    const out = rewriteMarkdown('![[架构.png|300]]', ['项目'], () => '/uploads/abc.png', () => true);
    expect(out).toBe('![](/uploads/abc.png)');
  });

  it('笔记嵌入降级成普通 wiki 链接', () => {
    const out = rewriteMarkdown('![[另一篇笔记]]', [], () => null, () => false);
    expect(out).toBe('[[另一篇笔记]]');
  });

  it('标准 Markdown 相对路径图片也重写', () => {
    const out = rewriteMarkdown('![](图片/架构.png)', ['项目'], () => '/uploads/abc.png', () => true);
    expect(out).toBe('![](/uploads/abc.png)');
  });

  it('外链与已上传地址保持原样', () => {
    const src = '![x](https://a.com/b.png) ![y](/uploads/c.png)';
    expect(rewriteMarkdown(src, [], () => '/uploads/new.png', () => true)).toBe(src);
  });

  it('找不到的引用原样保留', () => {
    expect(rewriteMarkdown('![[不存在.png]]', [], () => null, () => true)).toBe('![[不存在.png]]');
  });
});

// .docx 本身就是 zip: 若先按魔数判成压缩包, 会被拆成 word/document.xml 然后报"没找到 md"
describe('importBundle - docx 分流', () => {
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

  it('.docx 不会被当成 zip 拆开, 直接转成一篇笔记', async () => {
    const prisma = createFakePrisma();
    const uploaded = [];
    const summary = await importBundle({
      userId: 1,
      prisma,
      files: [{ originalname: '项目方案.docx', buffer: sampleDocx() }],
      saveAttachment: async (buffer, meta) => {
        uploaded.push(meta.ext);
        return { url: '/uploads/doc-img-' + uploaded.length + meta.ext };
      },
      options: { attachments: true, skipDuplicates: true }
    });

    expect(summary.documents).toBe(1);
    expect(summary.notes).toBe(1);
    expect(summary.attachments).toBe(1);
    expect(summary.skipped).toEqual([]);
    expect(prisma.state.notes).toHaveLength(1);
    expect(prisma.state.notes[0].title).toBe('项目方案');
    expect(prisma.state.notes[0].content).toContain('# 技术方案设计');
    expect(prisma.state.notes[0].content).toContain('/uploads/doc-img-1.png');
    // 没有目录前缀时不额外造分类
    expect(prisma.state.categories).toHaveLength(0);

    // 再导一次: 跳过同名, "转换篇数"也只算真正入库的
    const again = await importBundle({
      userId: 1,
      prisma,
      files: [{ originalname: '项目方案.docx', buffer: sampleDocx() }],
      saveAttachment: async () => {
        throw new Error('不应再上传附件');
      },
      options: { attachments: true, skipDuplicates: true }
    });
    expect(again.notes).toBe(0);
    expect(again.documents).toBe(0);
    expect(again.attachments).toBe(0);
    expect(again.skipped[0].reason).toBe('同名笔记已存在');
  });

  it('扩展名是 .docx 但内容不是 zip 时给出明确错误', async () => {
    await expect(importBundle({
      userId: 1,
      prisma: createFakePrisma(),
      files: [{ originalname: '假的.docx', buffer: Buffer.from('plain text') }],
      saveAttachment: async () => ({ url: '/uploads/x.png' }),
      options: {}
    })).rejects.toThrow(/不是有效的 \.docx/);
  });
});
