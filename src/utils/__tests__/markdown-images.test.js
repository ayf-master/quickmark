import { describe, it, expect } from 'vitest';
import { extractImageUrls } from '../markdown-images';

describe('extractImageUrls', () => {
  it('同时提取 Markdown 与 HTML 图片并去重', () => {
    const src = '![a](/uploads/a.png) <img src="/uploads/b.png"> ![c](/uploads/c.jpg) <img src="/uploads/a.png">';
    expect(extractImageUrls(src)).toEqual(['/uploads/a.png', '/uploads/c.jpg', '/uploads/b.png']);
  });

  it('没有图片时返回空数组', () => {
    expect(extractImageUrls('纯文本')).toEqual([]);
  });
});
