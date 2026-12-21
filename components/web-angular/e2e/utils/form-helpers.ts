import { Page, expect } from '@playwright/test';

/**
 * Form Helper Utilities for Playwright Tests
 * Reusable functions for interacting with forms and asserting results
 */

export interface RegisterFormData {
  email: string;
  firstName?: string;
  password: string;
  confirmPassword: string;
  termsAccepted: boolean;
}

/**
 * Fill out the registration form with provided data
 */
export async function fillRegisterForm(page: Page, data: RegisterFormData) {
  await page.getByLabel(/email/i).fill(data.email);
  
  // Fill firstName if provided
  if (data.firstName !== undefined) {
    await page.getByLabel(/first name/i).fill(data.firstName);
  }
  
  await page.getByLabel('Password', { exact: true }).fill(data.password);
  await page.getByLabel(/confirm password/i).fill(data.confirmPassword);
  
  // Handle checkbox - click the label element which contains the checkbox
  const checkbox = page.locator('input[type="checkbox"][formControlName="termsAccepted"]');
  const isCurrentlyChecked = await checkbox.isChecked();
  
  if (data.termsAccepted && !isCurrentlyChecked) {
    // Click the label to toggle the checkbox
    await page.locator('label.checkbox-label').click();
  } else if (!data.termsAccepted && isCurrentlyChecked) {
    // Uncheck by clicking the label
    await page.locator('label.checkbox-label').click();
  }
}

/**
 * Submit the registration form
 */
export async function submitRegisterForm(page: Page) {
  const button = page.getByRole('button', { name: /create account/i });
  // Only click if button is enabled, otherwise just assert it's disabled
  if (await button.isEnabled()) {
    await button.click();
  } else {
    // For disabled buttons, we'll just verify the state rather than trying to click
    await button.click({ force: true, timeout: 1000 }).catch(() => {
      // Clicking disabled button fails, which is expected
    });
  }
}

/**
 * Fill and submit the registration form
 */
export async function fillAndSubmitRegisterForm(page: Page, data: RegisterFormData) {
  await fillRegisterForm(page, data);
  await submitRegisterForm(page);
}

/**
 * Assert that a field error message is visible
 */
export async function expectFieldError(page: Page, errorText: string | RegExp) {
  await expect(page.getByText(errorText)).toBeVisible();
}

/**
 * Assert that a field error message is not visible
 */
export async function expectNoFieldError(page: Page, errorText: string | RegExp) {
  await expect(page.getByText(errorText)).not.toBeVisible();
}

/**
 * Assert that the submit button is disabled
 */
export async function expectSubmitDisabled(page: Page) {
  await expect(page.getByRole('button', { name: /create account/i })).toBeDisabled();
}

/**
 * Assert that the submit button is enabled
 */
export async function expectSubmitEnabled(page: Page) {
  await expect(page.getByRole('button', { name: /create account/i })).toBeEnabled();
}

/**
 * Assert that loading state is shown
 */
export async function expectLoadingState(page: Page) {
  await expect(page.getByText(/creating account/i)).toBeVisible();
}

/**
 * Clear a form field
 */
export async function clearField(page: Page, label: string | RegExp) {
  const field = page.getByLabel(label);
  await field.clear();
}

/**
 * Get valid registration data for testing
 */
export function getValidRegisterData(): RegisterFormData {
  return {
    email: 'test@example.com',
    firstName: 'John',
    password: 'Password123!',
    confirmPassword: 'Password123!',
    termsAccepted: true,
  };
}

/**
 * Get invalid email test cases
 */
export function getInvalidEmailCases() {
  return [
    'invalid',
    'invalid@',
    '@example.com',
    'test@',
    'test..test@example.com',
  ];
}

/**
 * Get invalid password test cases
 */
export function getInvalidPasswordCases() {
  return [
    { password: 'short', description: 'too short' },
    { password: 'password123!', description: 'missing uppercase' },
    { password: 'PASSWORD123!', description: 'missing lowercase' },
    { password: 'Password!', description: 'missing number' },
    { password: 'Password123', description: 'missing special character' },
  ];
}

// Login Form Helpers

export interface LoginFormData {
  email: string;
  password: string;
}

/**
 * Fill out the login form with provided data
 */
export async function fillLoginForm(page: Page, data: LoginFormData) {
  await page.getByLabel(/email/i).fill(data.email);
  await page.getByLabel(/password/i).fill(data.password);
}

/**
 * Submit the login form
 */
export async function submitLoginForm(page: Page) {
  await page.getByRole('button', { name: /sign in/i }).click();
}

/**
 * Fill and submit the login form
 */
export async function fillAndSubmitLoginForm(page: Page, data: LoginFormData) {
  await fillLoginForm(page, data);
  await submitLoginForm(page);
}

/**
 * Perform complete login action (navigate, fill, submit)
 */
export async function performLogin(page: Page, email: string = 'test@example.com', password: string = 'Password123!') {
  await page.goto('/auth/login');
  await fillLoginForm(page, { email, password });
  await submitLoginForm(page);
  await page.waitForURL('**/');
}

/**
 * Perform complete logout action
 */
export async function performLogout(page: Page) {
  const logoutButton = page.getByRole('button', { name: /logout/i });
  if (await logoutButton.isVisible().catch(() => false)) {
    await logoutButton.click();
    await page.waitForURL('**/');
  }
}

/**
 * Get valid login data for testing
 */
export function getValidLoginData(): LoginFormData {
  return {
    email: 'test@example.com',
    password: 'Password123!',
  };
}


