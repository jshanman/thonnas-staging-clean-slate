import { test as base } from '@playwright/test';

/**
 * API Mock Fixtures for Playwright Tests
 * Provides reusable mocking functions for API responses
 */

export interface ApiMockFixture {
  mockApiResponse: (route: string, response: any, status?: number) => Promise<void>;
  mockRegisterSuccess: () => Promise<void>;
  mockRegisterEmailExists: () => Promise<void>;
  mockRegisterServerError: () => Promise<void>;
  mockRegisterNetworkError: () => Promise<void>;
  mockLoginSuccess: () => Promise<void>;
  mockLoginInvalidCredentials: () => Promise<void>;
  mockLoginEmailNotVerified: () => Promise<void>;
  mockLogoutSuccess: () => Promise<void>;
  mockForgotPasswordSuccess: () => Promise<void>;
  mockForgotPasswordInvalidEmail: () => Promise<void>;
  mockResetPasswordSuccess: () => Promise<void>;
  mockResetPasswordInvalidToken: () => Promise<void>;
  mockResetPasswordExpiredToken: () => Promise<void>;
  mockResetPasswordTokenUsed: () => Promise<void>;
  mockResetPasswordWeakPassword: () => Promise<void>;
  mockUpdateProfileSuccess: () => Promise<void>;
  mockUpdateProfileValidationError: () => Promise<void>;
  mockChangePasswordSuccess: () => Promise<void>;
  mockChangePasswordInvalidCurrent: () => Promise<void>;
  mockUserProfile: () => Promise<void>;
}

export const test = base.extend<ApiMockFixture>({
  // Global setup: Mock GrowthBook API to prevent initialization errors
  page: async ({ page }, use) => {
    // Mock GrowthBook API endpoint (called during app initialization)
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

    // Listen to ALL console logs to debug issues
    page.on('console', msg => {
      const prefix = msg.type() === 'error' ? '[Browser Console Error]' : 
                    msg.type() === 'warning' ? '[Browser Console Warning]' : 
                    '[Browser Console]';
      // Log all console messages for debugging
      console.log(`${prefix}:`, msg.text());
    });

    // Override page.goto to wait for networkidle by default
    const originalGoto = page.goto.bind(page);
    page.goto = async (url: string | URL, options?: any) => {
      console.log(`[Test] Navigating to: ${url}`);
      const result = await originalGoto(url, {
        ...options,
        waitUntil: 'networkidle',
      });
      // Add a small delay to ensure Angular routing completes
      await page.waitForTimeout(200);
      console.log(`[Test] Navigation complete. Current URL: ${page.url()}`);
      return result;
    };

    await use(page);
  },

  mockApiResponse: async ({ page }, use) => {
    await use(async (route: string, response: any, status: number = 200) => {
      await page.route(`**/api/v1${route}`, async (route) => {
        await route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify(response),
        });
      });
    });
  },

  mockRegisterSuccess: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/register', async (route) => {
        // Wait a tiny bit to make loading state testable
        await new Promise(resolve => setTimeout(resolve, 100));
        
        // Create a valid JWT token structure (header.payload.signature)
        // Payload contains exp (expiration) far in the future
        const headerObj = { alg: 'HS256', typ: 'JWT' };
        const payloadObj = { 
          sub: '123', 
          email: 'test@example.com',
          exp: Math.floor(Date.now() / 1000) + 3600, // 1 hour from now
          iat: Math.floor(Date.now() / 1000)
        };
        
        // Encode as standard base64 (the decodeToken method uses atob which expects standard base64)
        const header = Buffer.from(JSON.stringify(headerObj)).toString('base64');
        const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64');
        const signature = 'mock_signature';
        const mockToken = `${header}.${payload}.${signature}`;
        
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            accessToken: mockToken,
            refreshToken: mockToken,
            expiresIn: 3600,
            user: {
              id: '123',
              email: 'test@example.com',
              roles: ['user'],
              isEmailVerified: false,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          }),
        });
      });
    });
  },

  mockRegisterEmailExists: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/register', async (route) => {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'EMAIL_ALREADY_EXISTS',
              message: 'Email address is already registered',
            },
          }),
        });
      });
    });
  },

  mockRegisterServerError: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/register', async (route) => {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'INTERNAL_SERVER_ERROR',
              message: 'An unexpected error occurred',
            },
          }),
        });
      });
    });
  },

  mockRegisterNetworkError: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/register', async (route) => {
        await route.abort('failed');
      });
    });
  },

  mockLoginSuccess: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/login', async (route) => {
        await new Promise(resolve => setTimeout(resolve, 100));
        
        const headerObj = { alg: 'HS256', typ: 'JWT' };
        const payloadObj = { 
          sub: '123', 
          email: 'test@example.com',
          exp: Math.floor(Date.now() / 1000) + 3600,
          iat: Math.floor(Date.now() / 1000)
        };
        
        const header = Buffer.from(JSON.stringify(headerObj)).toString('base64');
        const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64');
        const mockToken = `${header}.${payload}.mock_signature`;
        
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            accessToken: mockToken,
            refreshToken: mockToken,
            expiresIn: 900,
            user: {
              id: '123',
              email: 'test@example.com',
              roles: ['user'],
              isEmailVerified: true,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          }),
        });
      });
    });
  },

  mockLoginInvalidCredentials: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/login', async (route) => {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'INVALID_CREDENTIALS',
              message: 'Email or password is incorrect',
            },
          }),
        });
      });
    });
  },

  mockLoginEmailNotVerified: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/login', async (route) => {
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'EMAIL_NOT_VERIFIED',
              message: 'Please verify your email before logging in',
            },
          }),
        });
      });
    });
  },

  mockLogoutSuccess: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/logout', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            message: 'Successfully logged out',
          }),
        });
      });
    });
  },

  mockForgotPasswordSuccess: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/forgot-password', async (route) => {
        await new Promise(resolve => setTimeout(resolve, 100));
        
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            message: 'If an account with that email exists, a password reset link has been sent',
          }),
        });
      });
    });
  },

  mockForgotPasswordInvalidEmail: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/forgot-password', async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: {
              code: 'BAD_REQUEST',
              message: 'email must be an email',
            },
          }),
        });
      });
    });
  },

  mockResetPasswordSuccess: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/reset-password', async (route) => {
        // Add a slightly longer delay to make UI loading state observable
        await new Promise(resolve => setTimeout(resolve, 300));
        
        const headerObj = { alg: 'HS256', typ: 'JWT' };
        const payloadObj = { 
          sub: '123', 
          email: 'test@example.com',
          exp: Math.floor(Date.now() / 1000) + 3600,
          iat: Math.floor(Date.now() / 1000)
        };
        
        const header = Buffer.from(JSON.stringify(headerObj)).toString('base64');
        const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64');
        const mockToken = `${header}.${payload}.mock_signature`;
        
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            accessToken: mockToken,
            refreshToken: mockToken,
            expiresIn: 3600,
            user: {
              id: '123',
              email: 'test@example.com',
              roles: ['user'],
              isEmailVerified: true,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          }),
        });
      });
    });
  },

  mockResetPasswordInvalidToken: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/reset-password', async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: {
              code: 'BAD_REQUEST',
              message: 'Invalid or expired token',
            },
          }),
        });
      });
    });
  },

  mockResetPasswordExpiredToken: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/reset-password', async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: {
              code: 'BAD_REQUEST',
              message: 'Token has expired',
            },
          }),
        });
      });
    });
  },

  mockResetPasswordTokenUsed: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/reset-password', async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: {
              code: 'BAD_REQUEST',
              message: 'Token has already been used',
            },
          }),
        });
      });
    });
  },

  mockResetPasswordWeakPassword: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/reset-password', async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: {
              code: 'BAD_REQUEST',
              message: 'Password must contain at least one uppercase letter, one lowercase letter, one number, and one special character',
            },
          }),
        });
      });
    });
  },

  mockUpdateProfileSuccess: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/users/**', async (route) => {
        const method = route.request().method();
        
        if (method === 'GET') {
          // GET request - return user profile
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '123',
              email: 'test@example.com',
              firstName: 'Test',
              roles: ['user'],
              isEmailVerified: true,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }),
          });
        } else if (method === 'PUT') {
          // PUT request - profile update success
          await new Promise(resolve => setTimeout(resolve, 100));
          
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '123',
              email: 'test@example.com',
              firstName: 'UpdatedName',
              roles: ['user'],
              isEmailVerified: true,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }),
          });
        } else {
          // Unexpected method - return 405
          await route.fulfill({
            status: 405,
            body: 'Method Not Allowed',
          });
        }
      });
    });
  },

  mockUpdateProfileValidationError: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/users/**', async (route) => {
        const method = route.request().method();
        
        if (method === 'GET') {
          // GET request - return user profile
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '123',
              email: 'test@example.com',
              firstName: 'Test',
              roles: ['user'],
              isEmailVerified: true,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }),
          });
        } else if (method === 'PUT') {
          // PUT request - validation error
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              error: {
                code: 'VALIDATION_ERROR',
                message: 'firstName must be at least 2 characters long',
              },
            }),
          });
        } else {
          // Unexpected method - return 405
          await route.fulfill({
            status: 405,
            body: 'Method Not Allowed',
          });
        }
      });
    });
  },

  mockChangePasswordSuccess: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/change-password', async (route) => {
        await new Promise(resolve => setTimeout(resolve, 100));
        
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            message: 'Password successfully changed',
          }),
        });
      });
    });
  },

  mockChangePasswordInvalidCurrent: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/change-password', async (route) => {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'INVALID_CURRENT_PASSWORD',
              message: 'Current password is incorrect',
            },
          }),
        });
      });
    });
  },

  mockUserProfile: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/users/**', async (route) => {
        const method = route.request().method();
        
        // Handle GET requests for user profile, ignore others
        if (method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '123',
              email: 'test@example.com',
              firstName: 'Test',
              roles: ['user'],
              isEmailVerified: true,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }),
          });
        } else {
          // For non-GET methods, return 405 Method Not Allowed
          // Tests that need PUT should use mockUpdateProfileSuccess instead
          await route.fulfill({
            status: 405,
            contentType: 'application/json',
            body: JSON.stringify({
              error: {
                code: 'METHOD_NOT_ALLOWED',
                message: 'Method not allowed',
              },
            }),
          });
        }
      });
    });
  },
});

export { expect } from '@playwright/test';


