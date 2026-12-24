import { test as base } from '@playwright/test';

interface UserCountE2eFixture {
  mockLoginSuccess: () => Promise<void>;
  mockUserProfile: () => Promise<void>;
}

// @intent Keep tm-user-count e2e auth setup local to this module.
export const test = base.extend<UserCountE2eFixture>({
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

    await use(page);
  },

  mockLoginSuccess: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/auth/login', async (route) => {
        const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64');
        const payload = Buffer.from(JSON.stringify({
          sub: '123',
          email: 'test@example.com',
          exp: Math.floor(Date.now() / 1000) + 3600,
          iat: Math.floor(Date.now() / 1000),
        })).toString('base64');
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

  mockUserProfile: async ({ page }, use) => {
    await use(async () => {
      await page.route('**/api/v1/users/**', async (route) => {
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
      });
    });
  },
});

export { expect } from '@playwright/test';

