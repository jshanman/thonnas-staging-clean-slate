import { test, expect } from '@playwright/test';

test.describe('Application shell', () => {
  test('landing page loads', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /welcome to thonnas/i })).toBeVisible();
  });

  test('dashboard route loads', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible();
  });

  test('welcome route loads', async ({ page }) => {
    await page.goto('/welcome');
    await expect(page.locator('.welcome-container')).toBeVisible();
  });
});

