module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/test'],
  testMatch: ['**/__tests__/**/*.test.ts', '**/?(*.)+(spec|test).ts'],
  // @intent Jest's own default testMatch pattern ('**/?(*.)+(spec|test).ts') matches a BARE
  // file literally named test.ts/spec.ts, not just *.test.ts/*.spec.ts — this swept up the new
  // src/commands/test.ts command file (FEAT-012 US-6) as an empty test suite and failed the
  // full run. Excluded narrowly here rather than changing testMatch's broader semantics.
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/src/commands/test\\.ts$'],
  transform: {
    '^.+\\.ts$': 'ts-jest',
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/**/__tests__/**',
    '!src/**/*.test.ts',
  ],
  coverageThreshold: {
    global: {
      branches: 90,
      functions: 90,
      lines: 90,
      statements: 90,
    },
  },
  coverageReporters: ['text', 'text-summary', 'lcov', 'html'],
  setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  testTimeout: 10000,
  verbose: true,
  transformIgnorePatterns: [
    'node_modules/(?!(update-notifier)/)',
  ],
  // Mock ES modules that cause issues under Jest (CJS)
  moduleNameMapper: {
    '^update-notifier$': '<rootDir>/test/helpers/__mocks__/update-notifier.ts',
    '^ora$': '<rootDir>/test/helpers/__mocks__/ora.ts',
  },
  // @intent Run tests sequentially to avoid CLI lock contention across suites
  maxWorkers: 1,
};


