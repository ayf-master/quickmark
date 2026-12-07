import { describe, it, expect } from 'vitest';
import { formatTime, stripHtml, splitHighlight } from '../text.js';

describe('文本工具', () => {
  it('stripHtml 只保留文本', () => {
    expect(stripHtml('<p>Hello <strong>World</strong></p>')).toBe('Hello World');
    expect(stripHtml('')).toBe('');
    expect(stripHtml(null)).toBe('');
  });

  it('formatTime 区分今天与更早日期', () => {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:00`;
    expect(formatTime(today)).toMatch(/^\d{2}:\d{2}$/);
    expect(formatTime('2020-01-01 00:00:00')).toMatch(/1月/);
    expect(formatTime('')).toBe('');
  });

  it('splitHighlight 标出所有命中片段', () => {
    const segs = splitHighlight('组件通信与组件复用', '组件');
    expect(segs.filter(s => s.hit).map(s => s.text)).toEqual(['组件', '组件']);
    expect(segs.map(s => s.text).join('')).toBe('组件通信与组件复用');
  });

  it('splitHighlight 忽略大小写且不改变原文', () => {
    const segs = splitHighlight('Hello World', 'hello');
    expect(segs[0]).toEqual({ text: 'Hello', hit: true });
    expect(segs.map(s => s.text).join('')).toBe('Hello World');
  });

  it('splitHighlight 无关键词时原样返回', () => {
    expect(splitHighlight('标题', '')).toEqual([{ text: '标题', hit: false }]);
    expect(splitHighlight('', 'x')).toEqual([{ text: '', hit: false }]);
  });
});
