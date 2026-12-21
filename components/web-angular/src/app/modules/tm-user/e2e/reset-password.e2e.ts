import { test, expect } from './fixtures/api-mock';

test.describe('Reset Password Flow', () => {
  const validToken = 'valid-reset-token-123';
  
  test.describe('with valid token', () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(`/auth/reset-password?token=${validToken}`);
    });

    test('should display reset password form with token', async ({ page }) => {
      // Verify page title and subtitle
      await expect(page.locator('.reset-password-card h1')).toContainText('Reset Your Password');
      await expect(page.locator('.subtitle')).toContainText('Enter your new password below');
      
      // Verify form fields
      await expect(page.locator('input#password')).toBeVisible();
      await expect(page.locator('input#confirmPassword')).toBeVisible();
      await expect(page.locator('button[type="submit"]')).toBeVisible();
      await expect(page.locator('button[type="submit"]')).toContainText('Reset Password');
      
      // Verify back to login link
      await expect(page.locator('a[href="/auth/login"]')).toBeVisible();
      
      // Verify password toggle buttons
      await expect(page.locator('.toggle-password').first()).toBeVisible();
    });

    test('should toggle password visibility', async ({ page }) => {
      // Password should be hidden by default
      await expect(page.locator('input#password')).toHaveAttribute('type', 'password');
      
      // Click toggle button
      await page.locator('.toggle-password').first().click();
      
      // Password should be visible
      await expect(page.locator('input#password')).toHaveAttribute('type', 'text');
      
      // Click toggle button again
      await page.locator('.toggle-password').first().click();
      
      // Password should be hidden again
      await expect(page.locator('input#password')).toHaveAttribute('type', 'password');
    });

    test('should show validation error for empty password', async ({ page }) => {
      // Trigger validation by clicking in and out of password field
      await page.locator('input#password').click();
      await page.locator('input#password').blur();
      
      // Should show required errors
      await expect(page.locator('.error-message').first()).toContainText('Password is required');
    });

    test('should show password strength indicator', async ({ page }) => {
      // Enter password
      await page.locator('input#password').fill('Test');
      
      // Password strength indicator should appear
      await expect(page.locator('.password-strength')).toBeVisible();
      await expect(page.locator('.strength-text')).toBeVisible();
    });

    test('should show weak password strength for simple password', async ({ page }) => {
      // Enter weak password
      await page.locator('input#password').fill('test123');
      
      // Should show weak strength
      await expect(page.locator('.strength-text')).toContainText('Weak');
    });

    test('should show strong password strength for complex password', async ({ page }) => {
      // Enter strong password
      await page.locator('input#password').fill('Test123!@#Strong');
      
      // Should show strong strength
      await expect(page.locator('.strength-text')).toContainText('Strong');
    });

    test('should display password requirements checklist', async ({ page }) => {
      // Enter password to trigger requirements list
      await page.locator('input#password').fill('T');
      
      // Requirements list should be visible
      await expect(page.locator('.requirements-list')).toBeVisible();
      
      // All requirements should be visible
      await expect(page.locator('.requirement').nth(0)).toContainText('At least 8 characters');
      await expect(page.locator('.requirement').nth(1)).toContainText('One uppercase letter');
      await expect(page.locator('.requirement').nth(2)).toContainText('One lowercase letter');
      await expect(page.locator('.requirement').nth(3)).toContainText('One number');
      await expect(page.locator('.requirement').nth(4)).toContainText('One special character');
    });

    test('should mark requirements as met when satisfied', async ({ page }) => {
      // Enter password that meets some requirements
      await page.locator('input#password').fill('Test123!');
      
      // Check that requirements are marked as met
      const requirements = page.locator('.requirement');
      await expect(requirements.nth(0)).toHaveClass(/met/); // 8 characters
      await expect(requirements.nth(1)).toHaveClass(/met/); // uppercase
      await expect(requirements.nth(2)).toHaveClass(/met/); // lowercase
      await expect(requirements.nth(3)).toHaveClass(/met/); // number
      await expect(requirements.nth(4)).toHaveClass(/met/); // special char
    });

    test('should show validation error for password mismatch', async ({ page }) => {
      // Fill password
      await page.locator('input#password').fill('Test123!');
      
      // Fill different confirm password
      await page.locator('input#confirmPassword').fill('Different123!');
      await page.locator('input#confirmPassword').blur();
      
      // Should show mismatch error
      await expect(page.locator('.error-message').last()).toContainText('Passwords do not match');
    });

    test('should show validation error for password too short', async ({ page }) => {
      // Fill short password
      await page.locator('input#password').fill('Test1!');
      await page.locator('input#password').blur();
      
      // Should show minlength error
      await expect(page.locator('.error-message')).toContainText('Password must be at least 8 characters');
    });

    test('should disable submit button when form is invalid', async ({ page }) => {
      // Empty form should have disabled submit button
      await expect(page.locator('button[type="submit"]')).toBeDisabled();
      
      // Fill only password (not confirm)
      await page.locator('input#password').fill('Test123!');
      
      // Submit should still be disabled
      await expect(page.locator('button[type="submit"]')).toBeDisabled();
    });

    test('should enable submit button when form is valid', async ({ page }) => {
      // Fill valid password
      await page.locator('input#password').fill('Test123!');
      await page.locator('input#confirmPassword').fill('Test123!');
      
      // Submit should be enabled
      await expect(page.locator('button[type="submit"]')).toBeEnabled();
    });

    test('should successfully reset password and auto-login', async ({ page, mockResetPasswordSuccess }) => {
      await mockResetPasswordSuccess();
      
      // Fill valid password
      await page.locator('input#password').fill('NewPassword123!');
      await page.locator('input#confirmPassword').fill('NewPassword123!');
      
      // Submit form
      await page.locator('button[type="submit"]').click();
      
      // Should show loading state
      await expect(page.locator('button[type="submit"]')).toContainText('Resetting...');
      
      // Should redirect to home page (auto-login)
      await expect(page).toHaveURL('/');
      
      // Token should be stored in localStorage
      const token = await page.evaluate(() => localStorage.getItem('auth_token'));
      expect(token).toBeTruthy();
    });

    test('should handle invalid token error', async ({ page, mockResetPasswordInvalidToken }) => {
      await mockResetPasswordInvalidToken();
      
      // Fill valid password
      await page.locator('input#password').fill('NewPassword123!');
      await page.locator('input#confirmPassword').fill('NewPassword123!');
      
      // Submit form
      await page.locator('button[type="submit"]').click();
      
      // Should show error message
      await expect(page.locator('.error-card')).toBeVisible();
      // Error message should contain reference to expired/invalid link
      await expect(page.locator('.error-text')).toBeVisible();
      
      // Should show request new link button
      await expect(page.locator('.primary-button')).toBeVisible();
      await expect(page.locator('.primary-button')).toContainText('Request New Reset Link');
    });

    test('should handle expired token error', async ({ page, mockResetPasswordExpiredToken }) => {
      await mockResetPasswordExpiredToken();
      
      // Fill valid password
      await page.locator('input#password').fill('NewPassword123!');
      await page.locator('input#confirmPassword').fill('NewPassword123!');
      
      // Submit form
      await page.locator('button[type="submit"]').click();
      
      // Should show error message
      await expect(page.locator('.error-card')).toBeVisible();
      await expect(page.locator('.error-text')).toContainText('expired');
    });

    test('should handle used token error', async ({ page, mockResetPasswordTokenUsed }) => {
      await mockResetPasswordTokenUsed();
      
      // Fill valid password
      await page.locator('input#password').fill('NewPassword123!');
      await page.locator('input#confirmPassword').fill('NewPassword123!');
      
      // Submit form
      await page.locator('button[type="submit"]').click();
      
      // Should show error message
      await expect(page.locator('.error-card')).toBeVisible();
      await expect(page.locator('.error-text')).toContainText('already been used');
    });

    test('should navigate to forgot password from error page', async ({ page, mockResetPasswordInvalidToken }) => {
      await mockResetPasswordInvalidToken();
      
      // Trigger error
      await page.locator('input#password').fill('NewPassword123!');
      await page.locator('input#confirmPassword').fill('NewPassword123!');
      await page.locator('button[type="submit"]').click();
      
      // Wait for error
      await expect(page.locator('.error-card')).toBeVisible();
      
      // Click request new link button
      await page.locator('.primary-button').click();
      
      // Should navigate to forgot password page
      await expect(page).toHaveURL('/auth/forgot-password');
    });

    test('should navigate back to login', async ({ page }) => {
      // Click back to login link
      await page.locator('a[href="/auth/login"]').click();
      
      // Should navigate to login page
      await expect(page).toHaveURL('/auth/login');
    });
  });

  test.describe('without token', () => {
    test('should show error when no token provided', async ({ page }) => {
      await page.goto('/auth/reset-password');
      
      // Should show error card
      await expect(page.locator('.error-card')).toBeVisible();
      await expect(page.locator('.error-card h1')).toContainText('Invalid Reset Link');
      await expect(page.locator('.error-text')).toContainText('Invalid reset link');
      
      // Form should not be visible
      await expect(page.locator('form')).not.toBeVisible();
      
      // Should show request new link button
      await expect(page.locator('.primary-button')).toBeVisible();
    });

    test('should navigate to forgot password from no token error', async ({ page }) => {
      await page.goto('/auth/reset-password');
      
      // Wait for error
      await expect(page.locator('.error-card')).toBeVisible();
      
      // Click request new link button
      await page.locator('.primary-button').click();
      
      // Should navigate to forgot password page
      await expect(page).toHaveURL('/auth/forgot-password');
    });
  });

  // Note: Test for "authenticated users redirected from reset-password" is covered in
  // password-reset-complete-flow.spec.ts (line 240-270) with proper auth flow
});


