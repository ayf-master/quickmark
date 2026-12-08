/**
 * 搜索语法解析器
 *   tag:前端          按标签名过滤 (可多个, 取并集)
 *   cat:学习          按分类名过滤 (含子分类)
 *   title:组件        只在标题里搜
 *   is:pinned         只看收藏
 *   其余词             正文 + 标题全文检索
 *
 * 设计: 解析放在后端, 前端只做"有语法就跳过本地二次过滤"。
 * 这样语法规则只有一份, 以后加 is:due、tag:a,b 不用改两处。
 */

function stripQuotes(s) {
  const str = String(s || '');
  if (str.length >= 2 && str.startsWith('"') && str.endsWith('"')) return str.slice(1, -1);
  return str;
}

// 按空白切分, 但保留 "含 空格" 的引号串
function tokenize(input) {
  const matches = input.match(/(?:[^\s"]+|"[^"]*")+/g);
  return matches || [];
}

function parseSearchQuery(raw) {
  const result = { text: '', tags: [], categories: [], pinned: false, titleOnly: false };
  const input = String(raw || '').trim();
  if (!input) return result;

  const textParts = [];
  for (const token of tokenize(input)) {
    const m = /^(tag|cat|title|is):(.*)$/i.exec(token);
    if (!m) {
      textParts.push(stripQuotes(token));
      continue;
    }
    const key = m[1].toLowerCase();
    const value = stripQuotes(m[2]).trim();

    if (key === 'is') {
      if (value.toLowerCase() === 'pinned') result.pinned = true;
      else textParts.push(token); // 不认识的 is: 当普通关键词, 不吞掉用户输入
      continue;
    }
    if (!value) continue; // tag: 空值忽略

    if (key === 'tag') result.tags.push(value);
    else if (key === 'cat') result.categories.push(value);
    else if (key === 'title') { result.titleOnly = true; textParts.push(value); }
  }

  result.text = textParts.join(' ').trim();
  return result;
}

/** 判断查询串里是否用了语法 (前端据此决定要不要做本地二次过滤) */
function hasSearchSyntax(raw) {
  return /(^|\s)(tag|cat|title|is):/i.test(String(raw || ''));
}

module.exports = { parseSearchQuery, hasSearchSyntax };
