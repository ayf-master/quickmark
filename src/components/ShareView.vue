<template>
  <div class="share-root">
    <header class="share-head">
      <span class="share-brand">QuickMark</span>
      <span class="share-badge">只读分享</span>
    </header>

    <main class="share-main">
      <p v-if="state === 'loading'" class="share-hint">正在打开…</p>

      <div v-else-if="state === 'error'" class="share-empty">
        <h1>链接已失效</h1>
        <p>{{ errorText }}</p>
      </div>

      <article v-else class="share-article">
        <h1 class="share-title" data-share-title>{{ note.title || '无标题' }}</h1>
        <p class="share-meta" data-share-updated>更新于 {{ updatedText }}</p>
        <div class="share-body" v-html="html" @click="onBodyClick"></div>
      </article>
    </main>

    <footer class="share-foot">由 QuickMark 分享 · 内容仅作者可见性范围内的只读快照</footer>

    <div v-if="lightbox" class="share-lightbox" @click="lightbox = ''">
      <img :src="lightbox" alt="" />
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import API from '@/api/index.js';
import { createPreviewRenderer, renderPreview } from '@/utils/preview-renderer';

const props = defineProps({
  token: { type: String, required: true }
});

const state = ref('loading');
const note = ref(null);
const errorText = ref('');
const lightbox = ref('');

const md = createPreviewRenderer();
if (md) {
  // 分享页里的外链一律新窗口打开, 别把读者带离当前笔记
  const renderToken = md.renderer.renderToken.bind(md.renderer);
  md.renderer.rules.link_open = (tokens, idx, options) => {
    tokens[idx].attrSet('target', '_blank');
    tokens[idx].attrSet('rel', 'noopener noreferrer nofollow');
    return renderToken(tokens, idx, options);
  };
}

const html = computed(() => renderPreview(md, note.value?.content || ''));

const updatedText = computed(() => {
  const at = note.value?.updated_at;
  if (!at) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
});

onMounted(async () => {
  try {
    note.value = await API.getSharedNote(props.token);
    state.value = 'ready';
    document.title = (note.value.title || '分享的笔记') + ' · QuickMark';
  } catch (e) {
    state.value = 'error';
    errorText.value = e.status === 404
      ? '这个分享链接不存在，或者作者已经撤销了它。'
      : (e.message || '加载失败，请稍后再试。');
    document.title = '分享已失效 · QuickMark';
  }
});

function onBodyClick(e) {
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;
  const btn = target.closest('.img-zoom-btn');
  const img = target.closest('.img-wrapper img');
  const src = btn?.getAttribute('data-img-src') || img?.getAttribute('src');
  if (src) lightbox.value = src;
}
</script>

<style scoped>
.share-root {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--bg-panel);
  color: var(--text-primary);
}
.share-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border-subtle);
}
.share-brand {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
  background: linear-gradient(135deg, var(--color-primary), var(--color-accent));
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.share-badge {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  color: var(--text-tertiary);
  border: 1px solid var(--border-default);
}
.share-main {
  flex: 1;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  padding: 32px 20px 64px;
}
.share-hint {
  font-size: 13px;
  color: var(--text-tertiary);
}
.share-empty {
  padding: 56px 0;
  text-align: center;
}
.share-empty h1 {
  font-size: 18px;
  font-weight: 700;
  margin-bottom: 8px;
}
.share-empty p {
  font-size: 13px;
  color: var(--text-tertiary);
}
.share-title {
  font-size: 26px;
  font-weight: 700;
  line-height: 1.35;
  margin: 0 0 8px;
}
.share-meta {
  font-size: 12px;
  color: var(--text-tertiary);
  margin: 0 0 28px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border-subtle);
}
.share-body {
  font-size: 15px;
  line-height: 1.85;
  color: var(--text-primary);
  word-break: break-word;
}
.share-body :deep(h1),
.share-body :deep(h2),
.share-body :deep(h3),
.share-body :deep(h4) {
  margin: 28px 0 10px;
  font-weight: 700;
  line-height: 1.35;
}
.share-body :deep(h1) { font-size: 22px; padding-bottom: 6px; border-bottom: 1px solid var(--border-subtle); }
.share-body :deep(h2) { font-size: 19px; }
.share-body :deep(h3) { font-size: 17px; }
.share-body :deep(p) { margin: 12px 0; }
.share-body :deep(a) { color: var(--color-accent); text-decoration: none; }
.share-body :deep(a:hover) { text-decoration: underline; }
.share-body :deep(ul),
.share-body :deep(ol) { margin: 12px 0; padding-left: 24px; }
.share-body :deep(ul) { list-style: disc; }
.share-body :deep(ol) { list-style: decimal; }
.share-body :deep(li) { margin: 5px 0; }
.share-body :deep(blockquote) {
  margin: 16px 0;
  padding: 8px 14px;
  border-left: 3px solid var(--color-accent);
  background: var(--color-accent-subtle, rgba(91, 141, 239, 0.08));
  color: var(--text-secondary);
  border-radius: 0 4px 4px 0;
}
.share-body :deep(code) {
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 3px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  color: var(--color-accent);
}
.share-body :deep(pre) {
  background: var(--bg-input);
  padding: 14px 16px;
  border-radius: 8px;
  overflow-x: auto;
  margin: 16px 0;
}
.share-body :deep(pre code) { background: transparent; padding: 0; color: var(--text-primary); }
.share-body :deep(table) {
  border-collapse: collapse;
  width: 100%;
  margin: 16px 0;
  font-size: 14px;
}
.share-body :deep(th),
.share-body :deep(td) {
  border: 1px solid var(--border-default);
  padding: 7px 10px;
  text-align: left;
}
.share-body :deep(th) { background: var(--bg-hover); font-weight: 600; }
.share-body :deep(hr) { border: none; border-top: 1px solid var(--border-subtle); margin: 24px 0; }
.share-body :deep(img) { max-width: 100%; border-radius: 8px; margin: 12px 0; display: block; }
.share-body :deep(.img-wrapper) { position: relative; display: inline-block; max-width: 100%; }
.share-body :deep(.img-wrapper img) { cursor: zoom-in; }
.share-body :deep(.img-zoom-btn) { display: none; }
.share-body :deep(.wiki-link) {
  color: var(--text-secondary);
  border-bottom: 1px dashed var(--border-default);
  text-decoration: none;
}
.share-foot {
  padding: 18px 20px 28px;
  text-align: center;
  font-size: 11px;
  color: var(--text-tertiary);
}
.share-lightbox {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.82);
  cursor: zoom-out;
}
.share-lightbox img {
  max-width: 100%;
  max-height: 100%;
  border-radius: 6px;
}
</style>
