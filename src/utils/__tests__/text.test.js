import { describe, it, expect } from 'vitest';
import { formatTime, stripHtml } from '../text.js';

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
});
