import { test, expect } from '@playwright/test';
import { blockExternal, mockAppApis, TEST_USER, settleAnimations } from './helpers';

test.describe('Markdown 导入', () => {
  test('菜单打开导入弹层 → 选 .md → 提交 → 显示结果汇总', async ({ page }) => {
    await blockExternal(page);
    const captured = await mockAppApis(page, { me: TEST_USER });

    await page.goto('/');
    await settleAnimations(page);

    await page.locator('[data-tour="user-menu"]').click();
    await page.locator('[data-open-import]').click();
    await expect(page.locator('[data-import-dialog]')).toBeVisible();

    await page.locator('[data-import-file-input]').setInputFiles([
      { name: '架构设计.md', mimeType: 'text/markdown', buffer: Buffer.from('# 架构\n正文') },
      { name: '接口文档.md', mimeType: 'text/markdown', buffer: Buffer.from('# 接口\n正文') }
    ]);
    await expect(page.locator('[data-import-filecount]')).toContainText('已选 2 个文件');

    await page.locator('[data-import-submit]').click();

    await expect(page.locator('[data-import-result]')).toBeVisible();
    await expect(page.locator('[data-import-summary]')).toContainText('笔记 2 篇');
    await expect(page.locator('[data-import-summary]')).toContainText('新建分类 1 个');
    expect(captured.imports.length).toBe(1);
    expect(captured.imports[0].bytes).toBeGreaterThan(0);
  });

  test('选了不支持的格式 → 提示且不能提交', async ({ page }) => {
    await blockExternal(page);
    await mockAppApis(page, { me: TEST_USER });

    await page.goto('/');
    await settleAnimations(page);

    await page.locator('[data-tour="user-menu"]').click();
    await page.locator('[data-open-import]').click();

    await page.locator('[data-import-file-input]').setInputFiles([
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('纯文本') }
    ]);

    await expect(page.locator('[data-import-error]')).toContainText('只支持 .md / .docx / .pptx / .zip');
    await expect(page.locator('[data-import-submit]')).toBeDisabled();
  });
});

test.describe('Word / PPT 导入', () => {
  test('选 .docx 也能导入，结果显示转换篇数', async ({ page }) => {
    await blockExternal(page);
    await mockAppApis(page, { me: TEST_USER });
    // 后注册优先: 覆盖默认 mock, 返回带 documents 的结果
    await page.route('**/api/import/markdown', route => route.fulfill({
      json: {
        notes: 1,
        categories: 0,
        tags: 0,
        attachments: 1,
        documents: 1,
        skipped: [],
        warnings: [],
        root_stripped: null
      }
    }));

    await page.goto('/');
    await settleAnimations(page);

    await page.locator('[data-tour="user-menu"]').click();
    await page.locator('[data-open-import]').click();

    await page.locator('[data-import-file-input]').setInputFiles([
      {
        name: '技术方案.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04])
      }
    ]);
    await expect(page.locator('[data-import-filecount]')).toContainText('已选 1 个文件');
    await expect(page.locator('[data-import-error]')).toHaveCount(0);

    await page.locator('[data-import-submit]').click();
    await expect(page.locator('[data-import-summary]')).toContainText('转换 Office 文档 1 篇');
  });

  test('选 .pptx 也能导入，附件与分类一起展示', async ({ page }) => {
    await blockExternal(page);
    await mockAppApis(page, { me: TEST_USER });
    await page.route('**/api/import/markdown', route => route.fulfill({
      json: {
        notes: 1,
        categories: 0,
        tags: 0,
        attachments: 2,
        documents: 1,
        skipped: [],
        warnings: [],
        root_stripped: null
      }
    }));

    await page.goto('/');
    await settleAnimations(page);

    await page.locator('[data-tour="user-menu"]').click();
    await page.locator('[data-open-import]').click();

    await page.locator('[data-import-file-input]').setInputFiles([
      {
        name: '产品规划.pptx',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04])
      }
    ]);
    await expect(page.locator('[data-import-error]')).toHaveCount(0);
    await expect(page.locator('[data-import-filecount]')).toContainText('已选 1 个文件');

    await page.locator('[data-import-submit]').click();
    await expect(page.locator('[data-import-summary]')).toContainText('转换 Office 文档 1 篇');
    await expect(page.locator('[data-import-summary]')).toContainText('导入图片 2 张');
  });
});
