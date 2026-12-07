import { test, expect } from '@playwright/test';
import { blockExternal, mockAppApis, TEST_USER, settleAnimations } from './helpers';

test.describe('悬空 wiki 链接', () => {
  test('点未创建的链接 → 建同名笔记并打开', async ({ page }) => {
    await blockExternal(page);
    const captured = await mockAppApis(page, { me: TEST_USER });

    await page.goto('/');
    await settleAnimations(page);

    // 笔记 2 的正文里有 [[未创建的主题]]
    await page.locator('[data-id="2"]').click();

    const outlink = page.locator('[data-outlink="未创建的主题"]');
    await expect(outlink).toBeVisible();
    await expect(outlink).toContainText('未创建');

    await outlink.click();

    await expect.poll(() => captured.created.length).toBe(1);
    expect(captured.created[0].title).toBe('未创建的主题');

    // 创建后自动打开新笔记
    await expect(page.locator('input[aria-label="笔记标题"]')).toHaveValue('未创建的主题');
  });
});
