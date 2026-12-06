import { describe, it, expect, vi } from 'vitest';

const sanitize = vi.fn(html => `sanitized:${html}`);
vi.mock('dompurify', () => ({
  default: () => ({ sanitize })
}));

const { sanitizePreviewHtml, PREVIEW_CONFIG } = await import('../sanitize');

describe('Markdown 预览净化', () => {
  it('把渲染结果交给 DOMPurify', () => {
    expect(sanitizePreviewHtml('<p>x</p>')).toBe('sanitized:<p>x</p>');
    expect(sanitize).toHaveBeenCalledWith('<p>x</p>', PREVIEW_CONFIG);
  });

  it('禁止脚本与嵌入元素', () => {
    expect(PREVIEW_CONFIG.FORBID_TAGS).toEqual(
      expect.arrayContaining(['script', 'iframe', 'object', 'embed', 'form', 'style', 'link', 'meta'])
    );
  });

  it('禁止事件属性并保留标注/图片放大所需属性', () => {
    expect(PREVIEW_CONFIG.FORBID_ATTR).toEqual(expect.arrayContaining(['onerror', 'onload', 'onclick']));
    expect(PREVIEW_CONFIG.ADD_ATTR).toEqual(
      expect.arrayContaining(['data-img-src', 'aria-label', 'class', 'style', 'title'])
    );
    expect(PREVIEW_CONFIG.ADD_TAGS).toEqual(expect.arrayContaining(['button', 'svg', 'circle', 'sup']));
  });
});
