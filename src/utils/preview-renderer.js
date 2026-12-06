import markdownit from 'markdown-it';
import wikiPlugin from '@/utils/markdown-it-wiki';
import { renderAnnotations } from '@/utils/markdown-it-annotations';
import { sanitizePreviewHtml } from '@/utils/sanitize';

export function createPreviewRenderer() {
  if (typeof markdownit !== 'function') return null;
  const md = markdownit({
    html: true,
    linkify: true,
    typographer: true,
    breaks: true
  });
  md.use(wikiPlugin);

  md.renderer.rules.image = (tokens, idx) => {
    const token = tokens[idx];
    const src = token.attrGet('src') || '';
    const alt = token.content || '';
    const title = token.attrGet('title') || '';
    const titleAttr = title ? ` title="${title}"` : '';
    const imgHtml = `<img src="${src}" alt="${alt}"${titleAttr} loading="lazy">`;
    const escapedSrc = src.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    return `<div class="img-wrapper">
      ${imgHtml}
      <button class="img-zoom-btn" data-img-src="${escapedSrc}" type="button" aria-label="放大图片">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"/>
          <line x1="21" y1="21" x2="16.65" y2="16.65"/>
          <line x1="11" y1="8" x2="11" y2="14"/>
          <line x1="8" y1="11" x2="14" y2="11"/>
        </svg>
      </button>
    </div>`;
  };
  return md;
}

export function renderPreview(md, src) {
  try {
    if (!md) return '';
    return sanitizePreviewHtml(renderAnnotations(md.render(src || '')));
  } catch (e) {
    console.warn('Markdown 渲染失败:', e.message, '→ 回退原文');
    return '<pre style="white-space:pre-wrap;word-break:break-word">' +
      (src || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') +
      '</pre>';
  }
}
