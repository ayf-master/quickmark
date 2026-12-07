import { test, expect } from '@playwright/test';
import { blockExternal, mockAppApis, TEST_USER, settleAnimations } from './helpers';

test.describe('标签', () => {
  test('编辑器里新建并挂上标签 → PUT 带上完整 tag_ids', async ({ page }) => {
    await blockExternal(page);
    const captured = await mockAppApis(page, { me: TEST_USER });

    await page.goto('/');
    await settleAnimations(page);
    await page.locator('[data-id="1"]').click();

    // 笔记 1 的 fixture 自带「前端」标签
    await expect(page.locator('[data-note-tag="前端"]')).toBeVisible();

    const input = page.locator('[data-note-tag-input]');
    await input.fill('新标签');
    await input.press('Enter');

    // 先 POST /api/tags 建标签, 再 PUT /api/notes/1 挂上去
    await expect.poll(() => captured.tagCreated.length).toBe(1);
    expect(captured.tagCreated[0]).toMatchObject({ name: '新标签' });

    await expect.poll(() => captured.updates.length).toBeGreaterThan(0);
    expect(captured.updates[captured.updates.length - 1].tag_ids).toEqual([1, 99]);
  });

  test('点侧栏标签 → 列表请求带 tag_id 且标题变为 #标签名', async ({ page }) => {
    await blockExternal(page);
    const captured = await mockAppApis(page, { me: TEST_USER });

    await page.goto('/');
    await settleAnimations(page);

    await page.locator('[data-tag-id="2"]').click();

    await expect.poll(() => captured.tagFilters.filter(Boolean).length).toBeGreaterThan(0);
    expect(captured.tagFilters[captured.tagFilters.length - 1]).toBe('2');
    await expect(page.getByText('#读书').first()).toBeVisible();
  });
});
