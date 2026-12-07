import { test, expect } from '@playwright/test';
import { blockExternal, mockAppApis, TEST_USER, settleAnimations } from './helpers';

test.describe('只读分享', () => {
  test('编辑器生成分享链接 → 带上有效期', async ({ page }) => {
    await blockExternal(page);
    const captured = await mockAppApis(page, { me: TEST_USER });

    await page.goto('/');
    await settleAnimations(page);
    await page.locator('[data-id="1"]').click();

    await page.locator('[data-note-share]').click();
    await expect(page.locator('[data-share-dialog]')).toBeVisible();

    await page.locator('[data-share-expiry]').selectOption('7');
    await page.locator('[data-share-create]').click();

    await expect(page.locator('[data-share-link]')).toHaveValue(/\/s\/sharetoken0001$/);
    await expect.poll(() => captured.share.created.length).toBe(1);
    expect(captured.share.created[0]).toMatchObject({ expiresInDays: 7 });
  });

  test('已有链接时可直接撤销 → 回到可生成状态', async ({ page }) => {
    await blockExternal(page);
    const captured = await mockAppApis(page, {
      me: TEST_USER,
      share: { token: 'sharetoken0001', expires_at: null, created_at: '2026-12-07T08:00:00' }
    });
    page.on('dialog', d => d.accept());

    await page.goto('/');
    await settleAnimations(page);
    await page.locator('[data-id="1"]').click();

    await page.locator('[data-note-share]').click();
    await expect(page.locator('[data-share-link]')).toHaveValue(/\/s\/sharetoken0001$/);
    await expect(page.locator('[data-share-expiry-text]')).toContainText('永久有效');

    await page.locator('[data-share-revoke]').click();
    await expect.poll(() => captured.share.revoked).toBe(1);
    await expect(page.locator('[data-share-create]')).toBeVisible();
    await expect(page.locator('[data-share-link]')).toHaveCount(0);
  });

  test('公开页无需登录即可阅读正文', async ({ page }) => {
    await blockExternal(page);
    await page.route('**/api/share/sharetoken0001', route => route.fulfill({
      json: {
        title: '分享出来的笔记',
        content: '# 大标题\n\n这是**加粗**的正文。',
        updated_at: '2026-12-07T08:30:00'
      }
    }));

    await page.goto('/s/sharetoken0001');

    await expect(page.locator('[data-share-title]')).toHaveText('分享出来的笔记');
    await expect(page.locator('.share-body h1')).toHaveText('大标题');
    await expect(page.locator('.share-body strong')).toHaveText('加粗');
    // 分享页不该出现登录表单或应用侧边栏
    await expect(page.locator('aside')).toHaveCount(0);
  });

  test('失效链接显示提示而不是空白页', async ({ page }) => {
    await blockExternal(page);
    await page.route('**/api/share/gone0001', route =>
      route.fulfill({ status: 404, json: { error: '分享不存在或已失效' } }));

    await page.goto('/s/gone0001');

    await expect(page.getByText('链接已失效')).toBeVisible();
    await expect(page.getByText('这个分享链接不存在，或者作者已经撤销了它。')).toBeVisible();
  });
});
