import { describe, it, expect, vi } from 'vitest';
import { createPreviewRenderer, renderPreview } from '../preview-renderer';

describe('preview renderer', () => {
  it('渲染 Markdown 并给图片加放大按钮', () => {
    const md = createPreviewRenderer();
    expect(md).not.toBeNull();
    expect(md.render('**hello**')).toContain('<strong>hello</strong>');
    const html = md.render('![alt](/uploads/a.png)');
    expect(html).toContain('class="img-zoom-btn"');
    expect(html).toContain('data-img-src="/uploads/a.png"');
  });

  it('渲染器缺失时返回空字符串', () => {
    expect(renderPreview(null, '任意内容')).toBe('');
  });

  it('渲染抛错时回退为转义后的原文', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = { render() { throw new Error('boom'); } };
    expect(renderPreview(broken, '<script>x</script>')).toContain('&lt;script&gt;');
    warn.mockRestore();
  });
});
