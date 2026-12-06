import { describe, it, expect } from 'vitest';
import { findOrderedListMerge, renumberOrderedList } from '../ordered-list';

describe('有序列表续号合并', () => {
  it('检测到重新开始编号并给出合并方案', () => {
    const value = '1. a\n2. b\n1. c\n2. d';
    const merge = findOrderedListMerge(value, value.indexOf('1. c') + 1);
    expect(merge.targetNum).toBe(3);
    expect(merge.prevNum).toBe(2);
    expect(renumberOrderedList(value, merge)).toBe('1. a\n2. b\n3. c\n4. d');
  });

  it('本来就是续号时不提示合并', () => {
    const value = '1. a\n2. b';
    expect(findOrderedListMerge(value, value.indexOf('2. b') + 1)).toBeNull();
  });

  it('非有序列表行不提示合并', () => {
    expect(findOrderedListMerge('普通行\n另一行', 6)).toBeNull();
  });
});
