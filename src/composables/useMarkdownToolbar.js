export function useMarkdownToolbar(getTextarea) {
  function mdInsert(prefix, suffix, placeholder) {
    const ta = getTextarea();
    if (!ta) return;
    ta.focus();
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = ta.value.slice(start, end) || placeholder || '';
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    const newText = prefix + selected + (suffix || '');
    ta.value = before + newText + after;
    const cursor = start + newText.length;
    ta.setSelectionRange(cursor, cursor);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function toggleHeading(level) {
    const ta = getTextarea();
    if (!ta) return;
    ta.focus();
    const start = ta.selectionStart;
    const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
    const nlIdx = ta.value.indexOf('\n', start);
    const lineEnd = nlIdx === -1 ? ta.value.length : nlIdx;
    const currentLine = ta.value.slice(lineStart, lineEnd);
    const m = currentLine.match(/^(#{1,6})\s+/);
    const hadPrefix = m ? m[0].length : 0;
    const cleaned = hadPrefix ? currentLine.slice(hadPrefix) : currentLine;
    const newPrefix = '#'.repeat(level) + ' ';
    const isSameLevel = m && m[1].length === level;
    const placeholder = '标题' + level;
    const newLine = isSameLevel
      ? (cleaned || '')
      : (newPrefix + (cleaned || placeholder));
    const before = ta.value.slice(0, lineStart);
    const after = ta.value.slice(lineEnd);
    ta.value = before + newLine + after;
    const newCursor = lineStart + newLine.length;
    ta.setSelectionRange(newCursor, newCursor);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function affectedLines(value, start, end) {
    const firstLineStart = value.lastIndexOf('\n', start - 1) + 1;
    const actualEnd = start === end ? start : end;
    const lastNl = value.indexOf('\n', actualEnd);
    const lastLineEnd = lastNl === -1 ? value.length : lastNl;
    const lines = [];
    let pos = firstLineStart;
    while (pos <= lastLineEnd) {
      const nextNl = value.indexOf('\n', pos);
      if (nextNl === -1 || nextNl > lastLineEnd) {
        if (lastLineEnd > pos) lines.push({ start: pos, end: lastLineEnd });
        break;
      }
      if (nextNl > pos) lines.push({ start: pos, end: nextNl });
      pos = nextNl + 1;
    }
    return { lines, firstLineStart };
  }

  function toggleUnorderedList() {
    const ta = getTextarea();
    if (!ta) return;
    ta.focus();
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const { lines } = affectedLines(ta.value, start, end);
    if (lines.length === 0) return;

    const allOrdered = lines.every(l => /^(\d+)\.\s+/.test(ta.value.slice(l.start, l.end)));
    const allUnordered = lines.every(l => /^([-*+])\s+/.test(ta.value.slice(l.start, l.end)));

    if (allOrdered) {
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        const content = ta.value.slice(l.start, l.end);
        const m = content.match(/^(\d+)\.\s+/);
        if (m) {
          ta.value = ta.value.slice(0, l.start) + '- ' + content.slice(m[0].length) + ta.value.slice(l.end);
        }
      }
    } else if (allUnordered) {
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        const content = ta.value.slice(l.start, l.end);
        const m = content.match(/^([-*+])\s+/);
        if (m) {
          ta.value = ta.value.slice(0, l.start) + content.slice(m[0].length) + ta.value.slice(l.end);
        }
      }
    } else {
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        const content = ta.value.slice(l.start, l.end);
        ta.value = ta.value.slice(0, l.start) + '- ' + content + ta.value.slice(l.end);
      }
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function previousListNumber(value, firstLineStart) {
    if (firstLineStart <= 0) return null;
    const prevLineStart = value.lastIndexOf('\n', firstLineStart - 2) + 1;
    const prevLine = value.slice(prevLineStart, firstLineStart - 1);
    const m = prevLine.match(/^(\d+)\.\s+/);
    return m ? parseInt(m[1], 10) + 1 : null;
  }

  function toggleOrderedList() {
    const ta = getTextarea();
    if (!ta) return;
    ta.focus();
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const { lines, firstLineStart } = affectedLines(ta.value, start, end);
    if (lines.length === 0) return;

    const allUnordered = lines.every(l => /^([-*+])\s+/.test(ta.value.slice(l.start, l.end)));
    const allOrdered = lines.every(l => /^(\d+)\.\s+/.test(ta.value.slice(l.start, l.end)));

    if (allUnordered) {
      let num = previousListNumber(ta.value, firstLineStart) ?? 1;
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        const content = ta.value.slice(l.start, l.end);
        const m = content.match(/^([-*+])\s+/);
        if (m) {
          const prefix = (num + i) + '. ';
          ta.value = ta.value.slice(0, l.start) + prefix + content.slice(m[0].length) + ta.value.slice(l.end);
        }
      }
    } else if (allOrdered) {
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        const content = ta.value.slice(l.start, l.end);
        const m = content.match(/^(\d+)\.\s+/);
        if (m) {
          ta.value = ta.value.slice(0, l.start) + content.slice(m[0].length) + ta.value.slice(l.end);
        }
      }
    } else {
      const baseNum = previousListNumber(ta.value, firstLineStart) ?? 1;
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        const content = ta.value.slice(l.start, l.end);
        const prefix = (baseNum + i) + '. ';
        ta.value = ta.value.slice(0, l.start) + prefix + content + ta.value.slice(l.end);
      }
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function toggleInline(prefix, suffix) {
    const ta = getTextarea();
    if (!ta) return;
    ta.focus();
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = ta.value.slice(0, start);
    const selected = ta.value.slice(start, end);
    const after = ta.value.slice(end);
    if (start === end) {
      ta.value = before + prefix + suffix + after;
      ta.setSelectionRange(start + prefix.length, start + prefix.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (selected.startsWith(prefix) && selected.endsWith(suffix) && selected.length > prefix.length + suffix.length) {
      const inner = selected.slice(prefix.length, -suffix.length);
      ta.value = before + inner + after;
      ta.setSelectionRange(start, start + inner.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (before.endsWith(prefix) && after.startsWith(suffix)) {
      ta.value = before.slice(0, -prefix.length) + selected + after.slice(suffix.length);
      ta.setSelectionRange(start - prefix.length, start - prefix.length + selected.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    ta.value = before + prefix + selected + suffix + after;
    ta.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function toggleBold() { toggleInline('**', '**'); }
  function toggleItalic() { toggleInline('*', '*'); }
  function toggleStrikethrough() { toggleInline('~~', '~~'); }

  function toggleInlineCode() {
    const ta = getTextarea();
    if (!ta) return;
    ta.focus();
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = ta.value.slice(0, start);
    const selected = ta.value.slice(start, end);
    const after = ta.value.slice(end);

    if (start === end) {
      ta.value = before + '``' + after;
      ta.setSelectionRange(start + 1, start + 1);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (selected.startsWith('`') && selected.endsWith('`') && selected.length > 2) {
      const inner = selected.slice(1, -1);
      ta.value = before + inner + after;
      ta.setSelectionRange(start, start + inner.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (before.endsWith('`') && after.startsWith('`')) {
      ta.value = before.slice(0, -1) + selected + after.slice(1);
      ta.setSelectionRange(start - 1, start - 1 + selected.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    ta.value = before + '`' + selected + '`' + after;
    ta.setSelectionRange(start + 1, start + 1 + selected.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function toggleCodeBlock() {
    const ta = getTextarea();
    if (!ta) return;
    ta.focus();
    const start = ta.selectionStart;
    const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
    const nlIdx = ta.value.indexOf('\n', start);
    const lineEnd = nlIdx === -1 ? ta.value.length : nlIdx;
    const currentLine = ta.value.slice(lineStart, lineEnd);

    const prevLineStart = lineStart > 0 ? ta.value.lastIndexOf('\n', lineStart - 2) + 1 : -1;
    const prevLine = prevLineStart >= 0 ? ta.value.slice(prevLineStart, lineStart - 1) : '';
    const nextNl = ta.value.indexOf('\n', lineEnd + 1);
    const nextLine = nextNl > 0 ? ta.value.slice(lineEnd + 1, nextNl) : '';
    const prevIsFence = prevLine.trim() === '```';
    const nextIsFence = nextLine.trim() === '```';

    if (prevIsFence && nextIsFence) {
      const beforeFence = prevLineStart >= 0 ? ta.value.slice(0, prevLineStart) : '';
      const afterFence = ta.value.slice(nextNl);
      ta.value = beforeFence + currentLine + afterFence;
      const newCursor = beforeFence.length;
      ta.setSelectionRange(newCursor, newCursor + currentLine.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (/^```/.test(currentLine.trim())) {
      const before = ta.value.slice(0, lineStart);
      const after = ta.value.slice(lineEnd + 1);
      ta.value = before + after;
      ta.setSelectionRange(lineStart, lineStart);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const before = ta.value.slice(0, lineStart);
    const after = ta.value.slice(lineEnd);
    const newText = '```\n' + (currentLine || '代码') + '\n```';
    ta.value = before + newText + after;
    const cursor = lineStart + 4 + (currentLine || '代码').length;
    ta.setSelectionRange(cursor, cursor);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function mdInsertLink() {
    const ta = getTextarea();
    if (!ta) return;
    ta.focus();
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = ta.value.slice(start, end) || '链接文字';
    const url = window.prompt('链接地址:', 'https://');
    if (!url) return;
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    const newText = `[${selected}](${url})`;
    ta.value = before + newText + after;
    const cursor = start + newText.length;
    ta.setSelectionRange(cursor, cursor);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  return {
    mdInsert,
    toggleHeading,
    toggleUnorderedList,
    toggleOrderedList,
    toggleInline,
    toggleBold,
    toggleItalic,
    toggleStrikethrough,
    toggleInlineCode,
    toggleCodeBlock,
    mdInsertLink
  };
}
