export function findOrderedListMerge(value, pos) {
  if (!value) return null;
  const curLineStart = value.lastIndexOf('\n', pos - 1) + 1;
  const nextNl = value.indexOf('\n', curLineStart);
  const curLineEnd = nextNl === -1 ? value.length : nextNl;
  const curLine = value.slice(curLineStart, curLineEnd);
  const curM = curLine.match(/^(\d+)\.\s+/);
  if (!curM || curLineStart === 0) return null;
  const curNum = parseInt(curM[1], 10);
  const prevLineStart = value.lastIndexOf('\n', curLineStart - 2) + 1;
  const prevLine = value.slice(prevLineStart, curLineStart - 1);
  const prevM = prevLine.match(/^(\d+)\.\s+/);
  if (!prevM) return null;
  const prevNum = parseInt(prevM[1], 10);
  if (curNum !== prevNum + 1) {
    return { lineStart: curLineStart, targetNum: prevNum + 1, prevNum };
  }
  return null;
}

export function renumberOrderedList(value, merge) {
  if (!merge) return value;
  const lines = [];
  let pos = merge.lineStart;
  while (pos < value.length) {
    const nl = value.indexOf('\n', pos);
    const lineEnd = nl === -1 ? value.length : nl;
    const line = value.slice(pos, lineEnd);
    if (!/^(\d+)\.\s+/.test(line)) break;
    lines.push({ start: pos, end: lineEnd, content: line });
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (lines.length === 0) return value;
  let newContent = value;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    const m = l.content.match(/^(\d+)\.\s+/);
    if (m) {
      const prefix = (merge.targetNum + i) + '. ';
      newContent = newContent.slice(0, l.start) + prefix + l.content.slice(m[0].length) + newContent.slice(l.end);
    }
  }
  return newContent;
}
