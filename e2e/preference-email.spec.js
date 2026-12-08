import { test, expect } from '@playwright/test';
import { blockExternal, mockAppApis, TEST_USER, settleAnimations } from './helpers';

// 打开「用户菜单 → 个人偏好」
async function openPreference(page) {
  await page.locator('[aria-label="用户菜单"]').click();
  await page.getByText('个人偏好', { exact: true }).click();
  await expect(page.locator('[data-email-verify-status]')).toBeVisible();
}

test.describe('偏好面板 - 邮箱验证', () => {
  test('未验证邮箱: 发送验证码 → 提交 6 位码 → 徽章变已验证', async ({ page }) => {
    await blockExternal(page);
    const captured = await mockAppApis(page, { me: TEST_USER, emailVerified: false });

    await page.goto('/');
    await settleAnimations(page);
    await openPreference(page);

    const status = page.locator('[data-email-verify-status]');
    await expect(status).toContainText('e2e@example.com');
    await expect(status).toContainText('未验证');

    await page.locator('[data-email-verify-send]').click();
    await expect.poll(() => captured.emailVerify.sent).toBe(1);

    await page.locator('[data-email-verify-input]').fill('123456');
    await page.locator('[data-email-verify-submit]').click();

    await expect.poll(() => captured.emailVerify.codes.length).toBe(1);
    expect(captured.emailVerify.codes[0]).toEqual({ code: '123456' });

    await expect(status).toContainText('已验证');
    await expect(page.locator('[data-email-verify-input]')).toHaveCount(0);
  });

  test('开发模式回显验证码: 自动填入输入框', async ({ page }) => {
    await blockExternal(page);
    await mockAppApis(page, { me: TEST_USER, emailVerified: false });
    // 后注册的路由优先: 覆盖 helpers 里的默认实现, 模拟 ALLOW_DEV_CODE=1 的回显
    await page.route('**/api/auth/send-verification', route =>
      route.fulfill({ json: { ok: true, devCode: '654321' } }));

    await page.goto('/');
    await settleAnimations(page);
    await openPreference(page);

    await page.locator('[data-email-verify-send]').click();
    await expect(page.locator('[data-email-verify-input]')).toHaveValue('654321');
  });

  test('已验证邮箱: 只显示状态, 不出现发送/验证控件', async ({ page }) => {
    await blockExternal(page);
    await mockAppApis(page, { me: TEST_USER, emailVerified: true });

    await page.goto('/');
    await settleAnimations(page);
    await openPreference(page);

    await expect(page.locator('[data-email-verify-status]')).toContainText('已验证');
    await expect(page.locator('[data-email-verify-send]')).toHaveCount(0);
    await expect(page.locator('[data-email-verify-input]')).toHaveCount(0);
  });
});
