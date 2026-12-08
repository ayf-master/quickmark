<template>
  <transition name="modal">
    <div v-if="visible"
      class="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style="background: var(--bg-overlay);"
      role="dialog"
      aria-modal="true"
      aria-label="导入文档"
      data-import-dialog
      @click.self="close"
      @keydown.escape="close">
      <div class="w-full max-w-lg rounded-2xl shadow-xl overflow-hidden flex flex-col"
        style="background: var(--bg-elevated); border: 1px solid var(--border-default); max-height: 90vh;">
        <div class="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style="border-bottom: 1px solid var(--border-default);">
          <div>
            <h3 class="text-base font-semibold" style="color: var(--text-primary);">导入文档</h3>
            <p class="text-xs mt-0.5" style="color: var(--text-tertiary);">支持 Obsidian 仓库、.md、Word（.docx）、PPT（.pptx）或整包 .zip</p>
          </div>
          <button class="btn btn-icon-sm btn-ghost" aria-label="关闭" @click="close">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
            </svg>
          </button>
        </div>

        <!-- 导入结果 -->
        <div v-if="result" class="px-6 py-5" data-import-result>
          <div class="flex items-center gap-2 mb-3">
            <svg class="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              style="color: var(--color-success, #22c55e);">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/>
            </svg>
            <span class="text-sm font-semibold" style="color: var(--text-primary);">导入完成</span>
          </div>
          <ul class="text-sm space-y-1" style="color: var(--text-secondary);" data-import-summary>
            <li>笔记 {{ result.notes }} 篇</li>
            <li>新建分类 {{ result.categories }} 个</li>
            <li v-if="result.tags > 0">新建标签 {{ result.tags }} 个</li>
            <li v-if="result.documents > 0">转换 Office 文档 {{ result.documents }} 篇</li>
            <li v-if="result.attachments > 0">导入图片 {{ result.attachments }} 张</li>
          </ul>
          <p v-if="result.root_stripped" class="text-xs mt-3" style="color: var(--text-tertiary);">
            已去掉公共根目录「{{ result.root_stripped }}」，下级文件夹变成分类。
          </p>
          <div v-if="result.warnings && result.warnings.length" class="mt-3 text-xs"
            style="color: var(--color-warning, #f59e0b);" data-import-warnings>
            <p v-for="(w, i) in result.warnings.slice(0, 5)" :key="i">· {{ w }}</p>
          </div>
          <div v-if="result.skipped && result.skipped.length" class="mt-3 text-xs"
            style="color: var(--text-tertiary);">
            <p>跳过 {{ result.skipped.length }} 个文件</p>
            <p v-for="(s, i) in result.skipped.slice(0, 3)" :key="i" class="truncate">· {{ s.name }} — {{ s.reason }}</p>
          </div>
          <button class="btn btn-primary text-sm w-full mt-5" @click="close">完成</button>
        </div>

        <!-- 选择文件 -->
        <div v-else class="flex-1 overflow-y-auto px-6 py-5" style="min-height: 0;">
          <div class="rounded-xl px-4 py-6 text-center transition-colors"
            :style="{
              border: '1.5px dashed ' + (dragging ? 'var(--color-accent)' : 'var(--border-default)'),
              background: dragging ? 'var(--color-accent-subtle, rgba(91,141,239,0.08))' : 'var(--bg-input)'
            }"
            data-import-dropzone
            @dragover.prevent="dragging = true"
            @dragleave.prevent="dragging = false"
            @drop.prevent="onDrop">
            <svg class="w-8 h-8 mx-auto mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              style="color: var(--text-tertiary);">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6"
                d="M7 16a4 4 0 01-.88-7.9A5 5 0 1117 8h.5a3.5 3.5 0 010 7H16m-4-4v8m0-8l-3 3m3-3l3 3"/>
            </svg>
            <p class="text-sm" style="color: var(--text-secondary);">把 .zip / .md / .docx / .pptx 拖到这里</p>
            <div class="flex items-center justify-center gap-2 mt-3">
              <button type="button" class="btn btn-ghost text-sm" data-import-pick @click="fileInput?.click()">选择文件</button>
              <button type="button" class="btn btn-ghost text-sm" data-import-pick-dir @click="dirInput?.click()">选择文件夹</button>
            </div>
          </div>

          <input ref="fileInput" type="file" class="hidden" multiple
            accept=".zip,.md,.markdown,.docx,.pptx" data-import-file-input @change="onPick($event)" />
          <input ref="dirInput" type="file" class="hidden" webkitdirectory directory multiple
            data-import-dir-input @change="onPick($event)" />

          <div v-if="files.length" class="mt-4 rounded-lg px-3 py-2" style="background: var(--bg-input);">
            <p class="text-xs" style="color: var(--text-secondary);" data-import-filecount>
              已选 {{ files.length }} 个文件 · {{ totalSizeText }}
            </p>
            <p class="text-xs mt-1 truncate" style="color: var(--text-tertiary);">{{ files[0].name }}{{ files.length > 1 ? ' 等' : '' }}</p>
            <button type="button" class="text-xs mt-1 hover:opacity-70" style="color: var(--text-tertiary);" @click="reset">清空</button>
          </div>

          <label class="flex items-center gap-2 mt-4 text-sm cursor-pointer" style="color: var(--text-secondary);">
            <input type="checkbox" v-model="includeAttachments" class="accent-current" data-import-attachments />
            <span>一并导入正文引用到的图片</span>
          </label>

          <label class="flex items-center gap-2 mt-2 text-sm cursor-pointer" style="color: var(--text-secondary);">
            <input type="checkbox" v-model="skipDuplicates" class="accent-current" data-import-skip-duplicates />
            <span>跳过同分类下的同名笔记</span>
          </label>

          <ul class="mt-4 text-xs space-y-1.5 leading-relaxed" style="color: var(--text-tertiary);">
            <li>· 文件夹层级会变成分类（最多 6 层）</li>
            <li>· front-matter 的 <code>title</code> / <code>tags</code> 会被识别</li>
            <li>· Word（.docx）/ PPT（.pptx）会转成笔记：标题取文件名，幻灯片按页拆成二级标题</li>
            <li>· <code>[[双链]]</code> 原样保留，导入后可继续互相跳转</li>
            <li>· <code>.obsidian</code>、<code>.trash</code> 等隐藏目录自动跳过</li>
          </ul>

          <p v-if="error" class="text-xs mt-4" style="color: var(--color-danger);" data-import-error>{{ error }}</p>
        </div>

        <div v-if="!result" class="flex items-center justify-end gap-2 px-6 py-4 flex-shrink-0"
          style="border-top: 1px solid var(--border-default);">
          <button class="btn btn-ghost text-sm" @click="close">取消</button>
          <button class="btn btn-primary text-sm" data-import-submit
            :disabled="files.length === 0 || loading" @click="submit">
            {{ loading ? '导入中…' : '开始导入' }}
          </button>
        </div>
      </div>
    </div>
  </transition>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { store } from '@/store';
import API from '@/api/index.js';

const props = defineProps({
  visible: { type: Boolean, default: false }
});
const emit = defineEmits(['close', 'imported']);

const fileInput = ref(null);
const dirInput = ref(null);
const files = ref([]);
const includeAttachments = ref(true);
const skipDuplicates = ref(true);
const loading = ref(false);
const error = ref('');
const result = ref(null);
const dragging = ref(false);

const totalSizeText = computed(() => {
  const bytes = files.value.reduce((sum, f) => sum + (f.size || 0), 0);
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
});

watch(() => props.visible, (open) => {
  if (open) reset();
});

function reset() {
  files.value = [];
  error.value = '';
  result.value = null;
  loading.value = false;
  if (fileInput.value) fileInput.value.value = '';
  if (dirInput.value) dirInput.value.value = '';
}

function close() {
  if (loading.value) return;
  emit('close');
}

function takeFiles(list) {
  const picked = Array.from(list || []);
  if (picked.length === 0) return;
  const bad = picked.filter(f => !/\.(md|markdown|zip|docx|pptx)$/i.test(f.name));
  if (bad.length > 0) {
    error.value = '只支持 .md / .docx / .pptx / .zip，已忽略 ' + bad.length + ' 个其它文件';
  } else {
    error.value = '';
  }
  files.value = picked.filter(f => /\.(md|markdown|zip|docx|pptx)$/i.test(f.name));
}

function onPick(e) {
  takeFiles(e.target.files);
}

function onDrop(e) {
  dragging.value = false;
  takeFiles(e.dataTransfer?.files);
}

async function submit() {
  if (files.value.length === 0 || loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const form = new FormData();
    for (const file of files.value) {
      form.append('files', file, file.name);
    }
    // 文件夹上传时把相对路径单独传, multipart 的 filename 不可靠
    form.append('paths', JSON.stringify(files.value.map(f => f.webkitRelativePath || f.name)));
    form.append('options', JSON.stringify({
      attachments: includeAttachments.value,
      skipDuplicates: skipDuplicates.value
    }));
    result.value = await API.importMarkdown(form);
    await store.loadAll();
    emit('imported', result.value);
  } catch (e) {
    error.value = e.message || '导入失败';
  } finally {
    loading.value = false;
  }
}
</script>
