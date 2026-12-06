import { describe, it, expect } from 'vitest';
import { fmtDate } from '../gantt-parser.js';
import { buildDateRange, buildDays, buildMonthSlots, daysInMonth } from '../gantt-timeline.js';

describe('甘特表时间轴', () => {
  const now = new Date(2026, 11, 15, 12, 0, 0);

  it('按计划范围前后各扩 7 天', () => {
    const range = buildDateRange([{ plan: { start: '2026-12-10', end: '2026-12-20' } }], now);
    expect(fmtDate(range.start)).toBe('2026-12-03');
    expect(fmtDate(range.end)).toBe('2026-12-27');
  });

  it('空数据时起止都落在今天（保持原组件行为）', () => {
    const range = buildDateRange([], now);
    expect(fmtDate(range.start)).toBe('2026-12-15');
    expect(fmtDate(range.end)).toBe('2026-12-15');
  });

  it('生成日期列并标记今天 / 跨年', () => {
    const range = buildDateRange([{ plan: { start: '2026-12-20', end: '2027-01-05' } }], now);
    const days = buildDays(range, now);
    expect(days.find(d => d.key === '2026-12-15').isToday).toBe(true);
    expect(days[0].showYear).toBe(true);
    expect(days.find(d => d.key === '2027-01-01').showYear).toBe(true);
    expect(days.find(d => d.key === '2026-12-19').isWeekend).toBe(true);
  });

  it('生成月视图列宽', () => {
    const range = buildDateRange([{ plan: { start: '2026-12-10', end: '2027-01-10' } }], now);
    const slots = buildMonthSlots(range, 22);
    expect(slots.find(s => s.key === '2026-12').px).toBe(daysInMonth(2026, 12) * 22);
    expect(slots.find(s => s.key === '2027-01').days).toBe(31);
  });
});
