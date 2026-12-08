import { test, expect } from '@playwright/test';
import { blockExternal, mockAppApis, TEST_USER, settleAnimations } from './helpers';

test.describe('搜索语法', () => {
  test('输入 tag: 语法 → 原样发给后端, 结果不被本地过滤清空', async ({ page }) => {
    await blockExternal(page);
    const captured = await mockAppApis(page, { me: TEST_USER });

    await page.goto('/');
    await settleAnimations(page);

    await page.locator('[data-note-search-input]').fill('tag:前端');

    await expect.poll(() => captured.searches.filter(Boolean).length, { timeout: 8000 })
      .toBeGreaterThan(0);
    expect(captured.searches[captured.searches.length - 1]).toBe('tag:前端');

    // 关键回归: 带语法时前端不能再按整串做 includes 过滤, 否则列表会被清空
    await expect(page.locator('[data-id]')).toHaveCount(5);
  });

  test('普通关键词仍走本地二次过滤', async ({ page }) => {
    await blockExternal(page);
    await mockAppApis(page, { me: TEST_USER });

    await page.goto('/');
    await settleAnimations(page);

    await page.locator('[data-note-search-input]').fill('第一篇');

    await expect(page.locator('[data-id]')).toHaveCount(1);
    await expect(page.locator('[data-id="1"]')).toBeVisible();
    // 标题命中高亮: 用切片渲染 <mark>, 不是 v-html
    await expect(page.locator('[data-id="1"] mark')).toHaveText('第一篇');
  });
});
