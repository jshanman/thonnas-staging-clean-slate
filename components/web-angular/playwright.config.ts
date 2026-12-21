import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env['PLAYWRIGHT_BASE_URL'] || 'http://localhost:4200';
const skipWebServer = process.env['PLAYWRIGHT_SKIP_WEB_SERVER'] === '1';
const chromiumExecutablePath = process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'];
const videoMode = process.env['PLAYWRIGHT_DISABLE_VIDEO'] === '1' ? 'off' : 'retain-on-failure';

/**
 * Playwright configuration for headless browser testing
 * Tests run on multiple browsers (Chromium, Firefox, WebKit) to ensure cross-browser compatibility
 */
export default defineConfig({
  testDir: './',
  testMatch: /(?:^|[\\/])(?:e2e|src[\\/]app[\\/]modules[\\/]tm-[^\\/]+[\\/]e2e)[\\/].*\.(spec|e2e)\.ts/,
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 2 : 0,
  workers: process.env['CI'] ? 1 : undefined,
  reporter: [
    ['list'], // Console output
    ['html', { open: 'never' }] // Generate HTML report but don't open/serve it
  ],
  
  use: {
    baseURL,
    launchOptions: chromiumExecutablePath ? { executablePath: chromiumExecutablePath } : undefined,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: videoMode,
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    // Uncomment to test on additional browsers
    // {
    //   name: 'firefox',
    //   use: { ...devices['Desktop Firefox'] },
    // },
    // {
    //   name: 'webkit',
    //   use: { ...devices['Desktop Safari'] },
    // },
  ],

  // Start Angular dev server before running tests
  webServer: skipWebServer ? undefined : {
    command: 'npm run start',
    url: baseURL,
    reuseExistingServer: true, // Reuse existing server for faster test runs
    timeout: 120000,
  },
});


