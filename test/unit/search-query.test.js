import { describe, it, expect } from 'vitest';
import searchQuery from '../../prisma/search-query.js';

const { parseSearchQuery, hasSearchSyntax } = searchQuery;

describe('parseSearchQuery', () => {
  it('纯关键词原样保留', () => {
    const r = parseSearchQuery('组件 通信');
    expect(r.text).toBe('组件 通信');
    expect(r.tags).toEqual([]);
    expect(r.categories).toEqual([]);
    expect(r.pinned).toBe(false);
  });

  it('tag: 支持多个值, 其余词仍作为关键词', () => {
    const r = parseSearchQuery('tag:前端 tag:后端 生命周期');
    expect(r.tags).toEqual(['前端', '后端']);
    expect(r.text).toBe('生命周期');
  });

  it('cat: 支持引号包住的空格名', () => {
    const r = parseSearchQuery('cat:"学习方法 论" 复盘');
    expect(r.categories).toEqual(['学习方法 论']);
    expect(r.text).toBe('复盘');
  });

  it('title: 只搜标题并带上关键词', () => {
    const r = parseSearchQuery('title:组件');
    expect(r.titleOnly).toBe(true);
    expect(r.text).toBe('组件');
  });

  it('is:pinned 设为只看收藏', () => {
    expect(parseSearchQuery('is:pinned').pinned).toBe(true);
  });

  it('不认识的 is: 当作普通关键词, 不吞输入', () => {
    const r = parseSearchQuery('is:due 复习');
    expect(r.pinned).toBe(false);
    expect(r.text).toBe('is:due 复习');
  });

  it('空值语法忽略 (tag: 后面没内容)', () => {
    const r = parseSearchQuery('tag: 笔记');
    expect(r.tags).toEqual([]);
    expect(r.text).toBe('笔记');
  });

  it('空查询返回空结构', () => {
    expect(parseSearchQuery('   ')).toEqual({
      text: '', tags: [], categories: [], pinned: false, titleOnly: false
    });
  });
});

describe('hasSearchSyntax', () => {
  it('识别三种前缀', () => {
    expect(hasSearchSyntax('tag:前端')).toBe(true);
    expect(hasSearchSyntax('笔记 cat:学习')).toBe(true);
    expect(hasSearchSyntax('is:pinned')).toBe(true);
  });

  it('冒号出现在词中间不算语法', () => {
    expect(hasSearchSyntax('http://a.com')).toBe(false);
    expect(hasSearchSyntax('普通搜索')).toBe(false);
  });
});
