import { describe, it, expect, vi } from 'vitest';
import { useMarkdownToolbar } from '../useMarkdownToolbar';

function makeTextarea(value, start = 0, end = start) {
  return {
    value,
    selectionStart: start,
    selectionEnd: end,
    focus() {},
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    dispatchEvent() {}
  };
}

describe('useMarkdownToolbar', () => {
  it('标题级别纯切换，再点同一级恢复普通行', () => {
    const ta = makeTextarea('标题1');
    const t = useMarkdownToolbar(() => ta);
    t.toggleHeading(1);
    expect(ta.value).toBe('# 标题1');
    t.toggleHeading(2);
    expect(ta.value).toBe('## 标题1');
    t.toggleHeading(2);
    expect(ta.value).toBe('标题1');
  });

  it('粗体可包裹也可按上下文取消', () => {
    const ta = makeTextarea('hello world', 0, 5);
    const t = useMarkdownToolbar(() => ta);
    t.toggleBold();
    expect(ta.value).toBe('**hello** world');
    ta.setSelectionRange(2, 7);
    t.toggleBold();
    expect(ta.value).toBe('hello world');
  });

  it('多行列表可无序 / 有序交叉切换并取消', () => {
    const ta = makeTextarea('a\nb', 0, 3);
    const t = useMarkdownToolbar(() => ta);
    t.toggleUnorderedList();
    expect(ta.value).toBe('- a\n- b');
    ta.setSelectionRange(0, ta.value.length);
    t.toggleOrderedList();
    expect(ta.value).toBe('1. a\n2. b');
    ta.setSelectionRange(0, ta.value.length);
    t.toggleOrderedList();
    expect(ta.value).toBe('a\nb');
  });

  it('插入后光标停在完整语法末尾', () => {
    const ta = makeTextarea('', 0, 0);
    const t = useMarkdownToolbar(() => ta);
    t.mdInsert('![', '](/u/a.png)', '图片');
    expect(ta.value).toBe('![图片](/u/a.png)');
    expect(ta.selectionStart).toBe(ta.value.length);
  });

  it('代码块可包裹当前行', () => {
    const ta = makeTextarea('const a = 1', 0, 0);
    const t = useMarkdownToolbar(() => ta);
    t.toggleCodeBlock();
    expect(ta.value).toBe('```\nconst a = 1\n```');
  });

  it('插入链接使用选中文字', () => {
    window.prompt = vi.fn(() => 'https://example.com');
    const ta = makeTextarea('点这里', 0, 3);
    const t = useMarkdownToolbar(() => ta);
    t.mdInsertLink();
    expect(ta.value).toBe('[点这里](https://example.com)');
    delete window.prompt;
  });
});
