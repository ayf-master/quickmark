import { test, expect } from '@playwright/test';
import { blockExternal, mockAppApis, TEST_USER, settleAnimations } from './helpers';

test.describe('版本历史', () => {
  test('打开面板 → 选中版本 → 恢复 → 编辑器内容被替换', async ({ page }) => {
    await blockExternal(page);
    const captured = await mockAppApis(page, { me: TEST_USER });
    page.on('dialog', d => d.accept());

    await page.goto('/');
    await settleAnimations(page);
    await page.locator('[data-id="1"]').click();

    await page.locator('[data-note-history]').click();
    await expect(page.locator('[data-history-panel]')).toBeVisible();
    await expect(page.locator('[data-history-item]')).toHaveCount(2);

    await page.locator('[data-history-item="11"]').click();
    await expect(page.locator('[data-history-preview]')).toContainText('旧版本内容');

    await page.locator('[data-history-restore]').click();

    await expect.poll(() => captured.restored.length).toBe(1);
    expect(captured.restored[0]).toBe('11');

    // 面板关闭 + 正文换成恢复后的内容
    await expect(page.locator('[data-history-panel]')).toHaveCount(0);
    await expect(page.locator('textarea').first()).toHaveValue(/历史内容/);
  });
});
