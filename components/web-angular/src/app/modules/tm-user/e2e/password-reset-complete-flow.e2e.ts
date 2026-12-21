import { test, expect } from './fixtures/api-mock';

test.describe('Complete Password Reset Workflow', () => {
  test('should complete full password reset flow from login to reset', async ({ 
    page, 
    mockForgotPasswordSuccess,
    mockResetPasswordSuccess 
  }) => {
    await mockForgotPasswordSuccess();
    await mockResetPasswordSuccess();
    
    // Step 1: Start on login page
    await page.goto('/auth/login');
    await expect(page.locator('h2')).toContainText('Sign In');
    
    // Step 2: Click forgot password link
    await page.locator('a[href="/auth/forgot-password"]').click();
    await expect(page).toHaveURL('/auth/forgot-password');
    
    // Step 3: Fill email and submit forgot password request
    await page.locator('input#email').fill('test@example.com');
    await page.locator('button[type="submit"]').click();
    
    // Step 4: Verify success message displayed
    await expect(page.locator('.success-message')).toBeVisible();
    await expect(page.locator('.success-message h1')).toContainText('Check Your Email');
    
    // Step 5: Simulate user clicking email link (navigate to reset password with token)
    const resetToken = 'email-reset-token-123';
    await page.goto(`/auth/reset-password?token=${resetToken}`);
    
    // Step 6: Verify reset password form is displayed
    await expect(page.locator('.reset-password-card h1')).toContainText('Reset Your Password');
    await expect(page.locator('form')).toBeVisible();
    
    // Step 7: Fill new password
    const newPassword = 'NewSecurePassword123!';
    await page.locator('input#password').fill(newPassword);
    
    // Step 8: Verify password requirements are met
    await expect(page.locator('.requirements-list')).toBeVisible();
    const requirements = page.locator('.requirement');
    await expect(requirements.nth(0)).toHaveClass(/met/);
    await expect(requirements.nth(1)).toHaveClass(/met/);
    await expect(requirements.nth(2)).toHaveClass(/met/);
    await expect(requirements.nth(3)).toHaveClass(/met/);
    await expect(requirements.nth(4)).toHaveClass(/met/);
    
    // Step 9: Fill confirm password
    await page.locator('input#confirmPassword').fill(newPassword);
    
    // Step 10: Submit reset password form
    await page.locator('button[type="submit"]').click();
    
    // Step 11: Verify auto-login and redirect to home
    await expect(page).toHaveURL('/');
    
    // Step 12: Verify token is stored (user is authenticated)
    const token = await page.evaluate(() => localStorage.getItem('auth_token'));
    expect(token).toBeTruthy();
  });

  test('should handle user requesting multiple reset emails', async ({ 
    page, 
    mockForgotPasswordSuccess 
  }) => {
    await mockForgotPasswordSuccess();
    
    // First request
    await page.goto('/auth/forgot-password');
    await page.locator('input#email').fill('test@example.com');
    await page.locator('button[type="submit"]').click();
    
    // Verify success
    await expect(page.locator('.success-message')).toBeVisible();
    
    // Click back to login
    await page.locator('.primary-button').click();
    await expect(page).toHaveURL('/auth/login');
    
    // Click forgot password again
    await page.locator('a[href="/auth/forgot-password"]').click();
    
    // Second request with same email
    await page.locator('input#email').fill('test@example.com');
    await page.locator('button[type="submit"]').click();
    
    // Verify success message again
    await expect(page.locator('.success-message')).toBeVisible();
  });

  test('should prevent using old reset token after successful reset', async ({ 
    page,
    mockResetPasswordSuccess,
    mockResetPasswordTokenUsed
  }) => {
    const resetToken = 'used-reset-token-123';
    
    // First reset (successful)
    await mockResetPasswordSuccess();
    await page.goto(`/auth/reset-password?token=${resetToken}`);
    await page.locator('input#password').fill('NewPassword123!');
    await page.locator('input#confirmPassword').fill('NewPassword123!');
    await page.locator('button[type="submit"]').click();
    
    // Verify redirect to home
    await expect(page).toHaveURL('/');
    
    // Clear auth to simulate logging out
    await page.evaluate(() => localStorage.clear());
    
    // Try to use same token again
    await mockResetPasswordTokenUsed();
    await page.goto(`/auth/reset-password?token=${resetToken}`);
    
    // Fill form
    await page.locator('input#password').fill('AnotherPassword123!');
    await page.locator('input#confirmPassword').fill('AnotherPassword123!');
    await page.locator('button[type="submit"]').click();
    
    // Should show error
    await expect(page.locator('.error-card')).toBeVisible();
    await expect(page.locator('.error-text')).toContainText('already been used');
  });

  test('should handle expired token scenario', async ({ 
    page,
    mockForgotPasswordSuccess,
    mockResetPasswordExpiredToken
  }) => {
    await mockForgotPasswordSuccess();
    
    // Request reset email
    await page.goto('/auth/forgot-password');
    await page.locator('input#email').fill('test@example.com');
    await page.locator('button[type="submit"]').click();
    await expect(page.locator('.success-message')).toBeVisible();
    
    // Simulate user waiting too long and token expiring
    await mockResetPasswordExpiredToken();
    const expiredToken = 'expired-token-123';
    await page.goto(`/auth/reset-password?token=${expiredToken}`);
    
    // Try to reset with expired token
    await page.locator('input#password').fill('NewPassword123!');
    await page.locator('input#confirmPassword').fill('NewPassword123!');
    await page.locator('button[type="submit"]').click();
    
    // Should show expired error
    await expect(page.locator('.error-card')).toBeVisible();
    await expect(page.locator('.error-text')).toContainText('expired');
    
    // Click request new link
    await page.locator('.primary-button').click();
    await expect(page).toHaveURL('/auth/forgot-password');
    
    // Request new reset (should succeed)
    await page.locator('input#email').fill('test@example.com');
    await page.locator('button[type="submit"]').click();
    await expect(page.locator('.success-message')).toBeVisible();
  });

  test('should validate password strength throughout workflow', async ({ 
    page,
    mockForgotPasswordSuccess
  }) => {
    await mockForgotPasswordSuccess();
    
    // Go through forgot password flow
    await page.goto('/auth/forgot-password');
    await page.locator('input#email').fill('test@example.com');
    await page.locator('button[type="submit"]').click();
    await expect(page.locator('.success-message')).toBeVisible();
    
    // Navigate to reset password
    const resetToken = 'valid-token-123';
    await page.goto(`/auth/reset-password?token=${resetToken}`);
    
    // Try weak password
    await page.locator('input#password').fill('weak');
    await expect(page.locator('.strength-text')).toContainText('Weak');
    await expect(page.locator('button[type="submit"]')).toBeDisabled();
    
    // Try medium password
    await page.locator('input#password').clear();
    await page.locator('input#password').fill('Medium123');
    await expect(page.locator('.strength-text')).toContainText('Medium');
    
    // Try strong password
    await page.locator('input#password').clear();
    await page.locator('input#password').fill('StrongPass123!@#');
    await expect(page.locator('.strength-text')).toContainText('Strong');
    
    // Fill confirm password
    await page.locator('input#confirmPassword').fill('StrongPass123!@#');
    
    // Button should be enabled now
    await expect(page.locator('button[type="submit"]')).toBeEnabled();
  });

  test('should handle navigation throughout the flow', async ({ 
    page,
    mockForgotPasswordSuccess
  }) => {
    await mockForgotPasswordSuccess();
    
    // Start at login
    await page.goto('/auth/login');
    
    // Navigate to forgot password
    await page.locator('a[href="/auth/forgot-password"]').click();
    await expect(page).toHaveURL('/auth/forgot-password');
    
    // Navigate back to login
    await page.locator('a[href="/auth/login"]').click();
    await expect(page).toHaveURL('/auth/login');
    
    // Navigate to forgot password again
    await page.locator('a[href="/auth/forgot-password"]').click();
    
    // Submit request
    await page.locator('input#email').fill('test@example.com');
    await page.locator('button[type="submit"]').click();
    await expect(page.locator('.success-message')).toBeVisible();
    
    // Navigate to login from success page
    await page.locator('.primary-button').click();
    await expect(page).toHaveURL('/auth/login');
    
    // Navigate to reset password with token
    const resetToken = 'valid-token-123';
    await page.goto(`/auth/reset-password?token=${resetToken}`);
    await expect(page.locator('.reset-password-card h1')).toContainText('Reset Your Password');
    
    // Navigate back to login from reset page
    await page.locator('a[href="/auth/login"]').click();
    await expect(page).toHaveURL('/auth/login');
  });

  test('should prevent password reset when already authenticated', async ({ 
    page,
    mockLoginSuccess,
    mockUserProfile
  }) => {
    await mockLoginSuccess();
    await mockUserProfile();
    
    // Login first
    await page.goto('/auth/login');
    await page.locator('input#email').fill('test@example.com');
    await page.locator('input#password').fill('Password123!');
    await page.locator('button[type="submit"]').click();
    
    // Wait for redirect after login
    await page.waitForURL(/\/tm-user$/);
    
    // Try to access forgot password page
    await page.goto('/auth/forgot-password');
    
    // Should redirect (already authenticated)
    await page.waitForURL(/\/tm-user$/);
    expect(page.url()).toMatch(/\/tm-user$/);
    
    // Try to access reset password page
    await page.goto('/auth/reset-password?token=some-token');
    
    // Should redirect (already authenticated)
    await page.waitForURL(/\/tm-user$/);
    expect(page.url()).toMatch(/\/tm-user$/);
  });
});


