import { test as base, expect } from '@playwright/test';

// @intent Provide shell e2e tests with generic app startup behavior.
export const test = base.extend({
  page: async ({ page }, use) => {
    await page.route('**/api/features/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          features: {},
          dateUpdated: new Date().toISOString(),
        }),
      });
    });

    page.on('console', (msg) => {
      const prefix = msg.type() === 'error'
        ? '[Browser Console Error]'
        : msg.type() === 'warning'
          ? '[Browser Console Warning]'
          : '[Browser Console]';
      console.log(`${prefix}:`, msg.text());
    });

    const originalGoto = page.goto.bind(page);
    page.goto = async (url, options) => {
      console.log(`[Test] Navigating to: ${url}`);
      const result = await originalGoto(url, {
        ...options,
        waitUntil: 'networkidle',
      });
      await page.waitForTimeout(200);
      console.log(`[Test] Navigation complete. Current URL: ${page.url()}`);
      return result;
    };

    await use(page);
  },
});

export { expect };

