import { test, expect } from './fixtures/api-mock';

test.describe('Forgot Password Flow', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/auth/forgot-password');
  });

  test('should display forgot password form', async ({ page }) => {
    // Verify page title and subtitle
    await expect(page.locator('.forgot-password-card h1')).toContainText('Forgot Password?');
    await expect(page.locator('.subtitle')).toContainText('Enter your email address');
    
    // Verify form fields
    await expect(page.locator('input#email')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toContainText('Send Reset Link');
    
    // Verify back to login link
    await expect(page.locator('a[href="/auth/login"]')).toBeVisible();
  });

  test('should show validation error for empty email', async ({ page }) => {
    // Try to trigger validation by clicking in and out of email field
    await page.locator('input#email').click();
    await page.locator('input#email').blur();
    
    // Should show required error
    await expect(page.locator('.error-message')).toContainText('Email is required');
  });

  test('should show validation error for invalid email format', async ({ page }) => {
    // Enter invalid email
    await page.locator('input#email').fill('invalid-email');
    await page.locator('input#email').blur();
    
    // Should show invalid email error
    await expect(page.locator('.error-message')).toContainText('Please enter a valid email');
  });

  test('should disable submit button during loading', async ({ page, mockForgotPasswordSuccess }) => {
    await mockForgotPasswordSuccess();
    
    // Fill valid email
    await page.locator('input#email').fill('test@example.com');
    
    // Click submit
    await page.locator('button[type="submit"]').click();
    
    // Button should be disabled immediately
    await expect(page.locator('button[type="submit"]')).toBeDisabled();
    
    // Button should show loading text
    await expect(page.locator('button[type="submit"]')).toContainText('Sending...');
  });

  test('should successfully submit forgot password request', async ({ page, mockForgotPasswordSuccess }) => {
    await mockForgotPasswordSuccess();
    
    // Fill valid email
    await page.locator('input#email').fill('test@example.com');
    
    // Submit form
    await page.locator('button[type="submit"]').click();
    
    // Wait for success message
    await expect(page.locator('.success-message')).toBeVisible();
    await expect(page.locator('.success-message h1')).toContainText('Check Your Email');
    await expect(page.locator('.success-message .message')).toContainText('password reset link');
    await expect(page.locator('.success-message .instructions')).toContainText('check your email inbox and spam folder');
    
    // Verify form is hidden
    await expect(page.locator('form')).not.toBeVisible();
    
    // Verify return to login button is visible
    await expect(page.locator('.primary-button')).toBeVisible();
    await expect(page.locator('.primary-button')).toContainText('Return to Login');
  });

  test('should navigate back to login from success page', async ({ page, mockForgotPasswordSuccess }) => {
    await mockForgotPasswordSuccess();
    
    // Submit form
    await page.locator('input#email').fill('test@example.com');
    await page.locator('button[type="submit"]').click();
    
    // Wait for success message
    await expect(page.locator('.success-message')).toBeVisible();
    
    // Click return to login button
    await page.locator('.primary-button').click();
    
    // Should navigate to login page
    await expect(page).toHaveURL('/auth/login');
  });

  test('should navigate back to login from form', async ({ page }) => {
    // Click back to login link
    await page.locator('a[href="/auth/login"]').click();
    
    // Should navigate to login page
    await expect(page).toHaveURL('/auth/login');
  });

  test('should handle API error gracefully', async ({ page, mockForgotPasswordInvalidEmail }) => {
    await mockForgotPasswordInvalidEmail();
    
    // Fill invalid email
    await page.locator('input#email').fill('invalid@example.com');
    
    // Submit form
    await page.locator('button[type="submit"]').click();
    
    // Wait for error notification (handled by notification service)
    // The form should still be visible
    await expect(page.locator('form')).toBeVisible();
    
    // Button should be re-enabled
    await expect(page.locator('button[type="submit"]')).toBeEnabled();
  });

  test('should prevent submission with invalid email even if API is mocked', async ({ page, mockForgotPasswordSuccess }) => {
    await mockForgotPasswordSuccess();
    
    // Enter invalid email
    await page.locator('input#email').fill('not-an-email');
    await page.locator('input#email').blur();
    
    // Form should show validation error
    await expect(page.locator('.error-message')).toBeVisible();
    
    // Button should be disabled
    await expect(page.locator('button[type="submit"]')).toBeDisabled();
    
    // Success message should not appear
    await expect(page.locator('.success-message')).not.toBeVisible();
  });

  // Note: Test for "authenticated users redirected from forgot-password" is covered in
  // password-reset-complete-flow.spec.ts (line 240-270) with proper auth flow
});


