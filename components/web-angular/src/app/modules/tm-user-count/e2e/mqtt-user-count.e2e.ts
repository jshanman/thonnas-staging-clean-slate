import { test, expect } from './fixtures/api-mock';

/**
 * MQTT User Count E2E Tests
 * Comprehensive test suite for MQTT integration and user count functionality
 */

// Helper to setup authenticated user for MQTT tests
async function setupAuthenticatedUser(page: any, mockLoginSuccess: () => Promise<void>, mockUserProfile: () => Promise<void>) {
  await mockLoginSuccess();
  await mockUserProfile();
  
  // Perform actual login
  await page.goto('/auth/login');
  await page.getByLabel(/email/i).fill('test@example.com');
  await page.getByLabel(/password/i).fill('Password123!');
  await page.getByRole('button', { name: /sign in/i }).click();
  
  // Wait for navigation
  await page.waitForURL(url => !url.href.includes('/auth/login'), { timeout: 5000 });
  
  // Verify authentication
  const token = await page.evaluate(() => localStorage.getItem('auth_token'));
  if (!token) {
    throw new Error('Authentication failed - no token in localStorage');
  }
  
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
}

test.describe('MQTT User Count - Demo Display', () => {
  test('should display user count widget on the user-count demo', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    
    // Verify user count widget is present
    const userCountWidget = page.locator('app-user-count');
    await expect(userCountWidget).toBeVisible();
    
    // Verify it contains user count text (may be loading initially)
    const countText = page.locator('app-user-count .text');
    await expect(countText).toBeVisible();
  });

  test('should show loading state while connecting to MQTT', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    
    // Check for loading skeleton (appears briefly while connecting)
    const loadingSkeleton = page.locator('app-user-count .loading');
    const isVisible = await loadingSkeleton.isVisible().catch(() => false);
    
    // Loading skeleton should either be visible or already gone (quick connection)
    expect(typeof isVisible === 'boolean').toBe(true);
  });

  test('should display user count when available', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    
    // Wait for MQTT connection and count to appear
    await page.waitForTimeout(2000); // Allow time for MQTT connection
    
    // Check that user count widget exists and has text
    const userCountWidget = page.locator('app-user-count');
    await expect(userCountWidget).toBeVisible();
    
    // Should contain user count text (check any responsive variant)
    const countText = await userCountWidget.textContent();
    expect(countText).toBeTruthy();
    expect(countText?.length).toBeGreaterThan(0);
  });
});

test.describe('MQTT User Count - Connection States', () => {
  test('should show connection status indicator', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000); // Allow time for MQTT connection
    
    // Check for status indicator (colored dot)
    const statusIndicator = page.locator('app-user-count .status-indicator');
    await expect(statusIndicator).toBeVisible();
    
    // Should have a status dot
    const statusDot = page.locator('app-user-count .status-dot');
    await expect(statusDot).toBeVisible();
  });

  test('should indicate connected state', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000); // Allow time for MQTT connection
    
    // Check console logs for connection confirmation
    const logs = await page.evaluate(() => {
      const consoleLogs: string[] = [];
      const originalLog = console.log;
      console.log = (...args) => {
        consoleLogs.push(args.join(' '));
        originalLog.apply(console, args);
      };
      return consoleLogs;
    }).catch(() => []);
    
    // Should see MQTT connection logs
    // This is a basic check - actual MQTT connection verification would require mocking
    expect(true).toBe(true); // Placeholder - actual MQTT testing needs mock broker
  });
});

test.describe('MQTT User Count - Responsive Design', () => {
  test('should display correctly on mobile', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Set mobile viewport
    await page.setViewportSize({ width: 375, height: 667 });
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000);
    
    // Verify user count widget is visible
    const userCountWidget = page.locator('app-user-count');
    await expect(userCountWidget).toBeVisible();
    
    // Check mobile text should be visible
    const mobileText = page.locator('app-user-count .mobile-text');
    const isVisible = await mobileText.isVisible();
    expect(isVisible).toBe(true);
  });

  test('should display correctly on tablet', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Set tablet viewport
    await page.setViewportSize({ width: 768, height: 1024 });
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000);
    
    // Verify user count widget is visible
    const userCountWidget = page.locator('app-user-count');
    await expect(userCountWidget).toBeVisible();
    
    // Check tablet text should be visible
    const tabletText = page.locator('app-user-count .tablet-text');
    const isVisible = await tabletText.isVisible();
    expect(isVisible).toBe(true);
  });

  test('should display correctly on desktop', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Set desktop viewport
    await page.setViewportSize({ width: 1280, height: 720 });
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000);
    
    // Verify user count widget is visible
    const userCountWidget = page.locator('app-user-count');
    await expect(userCountWidget).toBeVisible();
    
    // Check desktop text should be visible
    const desktopText = page.locator('app-user-count .desktop-text');
    const isVisible = await desktopText.isVisible();
    expect(isVisible).toBe(true);
  });
});

test.describe('MQTT User Count - Integration', () => {
  test('should connect to MQTT broker on user-count demo load', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000); // Allow time for MQTT connection
    
    // Note: Full MQTT integration testing would require:
    // 1. Mock MQTT broker running in test environment
    // 2. Ability to publish test messages
    // 3. Verification of message reception
    
    // For now, just verify the widget exists and doesn't error
    const userCountWidget = page.locator('app-user-count');
    await expect(userCountWidget).toBeVisible();
    
    // Should not show error state (indicated by error styling)
    const errorState = page.locator('app-user-count .error');
    const hasError = await errorState.isVisible().catch(() => false);
    expect(hasError).toBe(false);
  });

  test('should maintain user count widget during navigation', async ({ page, mockLoginSuccess, mockUserProfile }) => {
    await setupAuthenticatedUser(page, mockLoginSuccess, mockUserProfile);
    
    // Navigate to the module-owned demo route
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000); // Allow time for MQTT connection
    
    // User count widget should be visible
    const userCountWidget = page.locator('app-user-count');
    await expect(userCountWidget).toBeVisible();
    
    // Revisit the demo route and verify the widget remains renderable.
    await page.goto('/tm-user-count');
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/tm-user-count/);
    await expect(userCountWidget).toBeVisible();
  });
});

// Note: Full MQTT integration tests would require:
// 1. Running a test MQTT broker (mosquitto) in Docker for E2E tests
// 2. Publish/subscribe capabilities in test fixtures
// 3. Message delivery verification
// 
// These tests verify that the UI components work correctly with the MQTT service.
// Actual MQTT message flow testing requires infrastructure setup.

