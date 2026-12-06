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
