import { parseDate, fmtDate, chineseWeekday } from '@/utils/gantt-parser.js';

export function daysInMonth(y, m) {
  return new Date(y, m, 0).getDate();
}

export function buildDateRange(items, now = new Date()) {
  if (!items.length) return { start: new Date(now), end: new Date(now) };
  let min = null;
  let max = null;
  for (const n of items) {
    const s = parseDate(n.plan.start);
    const e = parseDate(n.plan.end);
    if (s && (!min || s < min)) min = new Date(s);
    if (e && (!max || e > max)) max = new Date(e);
  }
  if (!min) min = new Date(now);
  if (!max) max = new Date(now);
  min.setDate(min.getDate() - 7);
  max.setDate(max.getDate() + 7);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  if (min > today) min = new Date(+today - 7 * 86400000);
  if (max < today) max = new Date(+today + 7 * 86400000);
  return { start: min, end: max };
}

export function buildDays(range, now = new Date()) {
  const { start, end } = range;
  const list = [];
  const cur = new Date(start);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  let prevYear = null;
  while (cur <= end) {
    const d = new Date(cur);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const showYear = y !== prevYear;
    prevYear = y;
    list.push({
      key: fmtDate(d),
      year: y,
      showYear,
      month: m,
      day: d.getDate(),
      weekday: '周' + chineseWeekday(d),
      date: d,
      isWeekend: d.getDay() === 0 || d.getDay() === 6,
      isToday: +d === +today
    });
    cur.setDate(cur.getDate() + 1);
  }
  return list;
}

export function buildMonthSlots(range, dayW) {
  const { start, end } = range;
  const list = [];
  const cur = new Date(start.getFullYear(), start.getMonth(), 1);
  while (cur <= end) {
    const y = cur.getFullYear();
    const m = cur.getMonth() + 1;
    const count = daysInMonth(y, m);
    list.push({
      key: `${y}-${String(m).padStart(2, '0')}`,
      year: y,
      month: m,
      days: count,
      px: count * dayW
    });
    cur.setMonth(cur.getMonth() + 1);
  }
  return list;
}
