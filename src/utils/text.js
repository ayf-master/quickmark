export function stripHtml(text) {
  if (!text) return '';
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return doc.body.textContent || '';
}

export function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts.replace(' ', 'T'));
  const now = new Date();
  const diff = now - d;
  const dayMs = 24 * 60 * 60 * 1000;
  if (diff < dayMs && d.getDate() === now.getDate()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  if (diff < 2 * dayMs) return '昨天';
  if (diff < 7 * dayMs) return Math.floor(diff / dayMs) + '天前';
  return d.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
}

/**
 * 把文本按关键字切成 [{ text, hit }], 供模板输出 <mark>
 * 用切片而不是 v-html: 笔记标题是用户输入, 拼 HTML 会有 XSS 风险
 */
export function splitHighlight(text, needle) {
  const src = String(text || '');
  const q = String(needle || '').trim();
  if (!q || !src) return [{ text: src, hit: false }];

  const lower = src.toLowerCase();
  const target = q.toLowerCase();
  const out = [];
  let i = 0;
  while (i < src.length) {
    const idx = lower.indexOf(target, i);
    if (idx === -1) {
      out.push({ text: src.slice(i), hit: false });
      break;
    }
    if (idx > i) out.push({ text: src.slice(i, idx), hit: false });
    out.push({ text: src.slice(idx, idx + target.length), hit: true });
    i = idx + target.length;
  }
  return out.length > 0 ? out : [{ text: src, hit: false }];
}
