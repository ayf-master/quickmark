import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  docxToMarkdown,
  applyDocxImages,
  splitTitle,
  convertDocx,
  PNG_PLACEHOLDER
} = require('../prisma/convert-office.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = fs.readFileSync(path.join(here, 'fixtures', 'sample.docx'));
const sampleCn = fs.readFileSync(path.join(here, 'fixtures', 'sample-cn.docx'));

describe('docx → Markdown', () => {
  it('标题、加粗、嵌套列表、表格、图片都能还原', async () => {
    const { markdown, images } = await docxToMarkdown(sample);
    expect(markdown).toContain('# 技术方案设计');
    expect(markdown).toContain('## 接口约定');
    expect(markdown).toContain('**加粗的关键结论**');
    expect(markdown).toContain('-   第一项');
    expect(markdown).toMatch(/^ {4}- {3}第一项的子项$/m);
    expect(markdown).toContain('| 字段 | 类型 |');
    expect(markdown).toContain('| id | integer |');
    expect(markdown).toContain(PNG_PLACEHOLDER + '1__');
    expect(images).toHaveLength(1);
    expect(images[0].meta.ext).toBe('.png');
  });

  it('中文 Word 的「标题 1」样式也能映射成 h1', async () => {
    const { markdown } = await docxToMarkdown(sampleCn);
    expect(markdown.split('\n')[0]).toBe('# 技术方案设计');
  });

  it('不是 docx 时给出明确错误（提示 .doc 要另存）', async () => {
    const err = await docxToMarkdown(Buffer.from('这不是一个 docx 文件, 长度足够长了')).catch(e => e);
    expect(err.statusCode).toBe(400);
    expect(err.message).toContain('.docx');
  });

  it('空 buffer 直接拒绝', async () => {
    const err = await docxToMarkdown(Buffer.alloc(0)).catch(e => e);
    expect(err.statusCode).toBe(400);
  });
});

describe('标题与正文切分', () => {
  it('没有文件名时取首个 H1 当标题, 并从正文去掉这行', () => {
    const { title, content } = splitTitle('# 项目方案\n\n正文第一段', '');
    expect(title).toBe('项目方案');
    expect(content).toBe('正文第一段');
  });

  it('有文件名时以文件名为准（与 md 导入的规则一致）', () => {
    const { title } = splitTitle('# 项目方案\n\n正文', '3月需求评审');
    expect(title).toBe('3月需求评审');
  });

  it('没有 H1 时退回文件名', () => {
    const { title, content } = splitTitle('只有正文', '会议纪要');
    expect(title).toBe('会议纪要');
    expect(content).toBe('只有正文');
  });

  it('H1 与文件名不同时保留 H1', () => {
    const { title, content } = splitTitle('# 另一件事\n\n正文', '文件名');
    expect(title).toBe('文件名');
    expect(content).toContain('# 另一件事');
  });
});

describe('docx 图片落地', () => {
  const images = [{ buffer: Buffer.from('x'), meta: { ext: '.png', mime: 'image/png' } }];

  it('只上传正文里出现的占位符', async () => {
    let called = 0;
    const filled = await applyDocxImages('![]( ' + PNG_PLACEHOLDER + '1__ )'.replace(' ', ''), images, async () => {
      called += 1;
      return { url: '/uploads/a.png' };
    });
    expect(called).toBe(1);
    expect(filled.attachments).toBe(1);
    expect(filled.content).toContain('/uploads/a.png');
    expect(filled.content).not.toContain(PNG_PLACEHOLDER);
  });

  it('图没进正文就不占配额', async () => {
    let called = 0;
    const filled = await applyDocxImages('纯文字，没有图', images, async () => {
      called += 1;
      return { url: '/uploads/a.png' };
    });
    expect(called).toBe(0);
    expect(filled.attachments).toBe(0);
  });

  it('上传失败时清掉占位符并给出警告', async () => {
    const filled = await applyDocxImages('图: ' + PNG_PLACEHOLDER + '1__', images, async () => {
      throw new Error('空间已满');
    });
    expect(filled.content).not.toContain(PNG_PLACEHOLDER);
    expect(filled.attachments).toBe(0);
    expect(filled.warnings[0]).toContain('空间已满');
  });
});

describe('一步式转换', () => {
  it('返回标题、正文、附件数', async () => {
    const result = await convertDocx(sample, {
      saveAttachment: async (buf, meta) => ({ url: '/uploads/x' + meta.ext })
    });
    expect(result.title).toBe('技术方案设计');
    expect(result.content.startsWith('# 技术方案设计')).toBe(false);
    expect(result.content).toContain('![](/uploads/x.png)');
    expect(result.attachments).toBe(1);
  });
});
