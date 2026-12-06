import createDOMPurify from 'dompurify';

const DOMPurify = typeof window !== 'undefined' ? createDOMPurify(window) : createDOMPurify();

export const PREVIEW_CONFIG = {
  ADD_TAGS: ['button', 'sup', 'svg', 'circle', 'line', 'path', 'g'],
  ADD_ATTR: [
    'data-img-src', 'aria-label', 'loading', 'type',
    'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2',
    'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
    'fill', 'viewBox', 'class', 'style', 'title'
  ],
  FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'style', 'link', 'meta'],
  FORBID_ATTR: ['onerror', 'onload', 'onclick', 'formaction', 'srcset']
};

export function sanitizePreviewHtml(html) {
  return DOMPurify.sanitize(html, PREVIEW_CONFIG);
}
