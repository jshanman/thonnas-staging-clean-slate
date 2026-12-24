/**
 * Jest Setup File
 * Sets up global test environment including environment variables
 */

// Set test environment variables
process.env['NODE_ENV'] = 'test';
process.env['PORT'] = '3001';
process.env['MONGO_URI'] = 'mongodb://localhost:27017';
process.env['MONGO_DATABASE'] = 'test-db';
process.env['CORS_ALLOWED_ORIGINS'] = 'http://localhost:4200';

// Suppress console errors in tests unless explicitly testing error handling
const originalError = console.error;
beforeAll(() => {
  console.error = (...args: any[]) => {
    if (
      typeof args[0] === 'string' &&
      (args[0].includes('health check failed') || 
       args[0].includes('GlobalExceptionFilter'))
    ) {
      return;
    }
    originalError.call(console, ...args);
  };
});

afterAll(() => {
  console.error = originalError;
});


