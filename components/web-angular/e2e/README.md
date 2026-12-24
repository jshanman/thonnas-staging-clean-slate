# Headless Browser Testing - E2E Tests

## Overview

This directory contains end-to-end (E2E) tests using Playwright for the Web Frontend component.

## Quick Start

### Run tests

```bash
npm run test:e2e
```

### Run tests in UI mode (interactive)

```bash
npm run test:e2e:ui
```

### Run tests with browser visible

```bash
npm run test:e2e:headed
```

### Debug tests

```bash
npm run test:e2e:debug
```

### View HTML test report

```bash
npm run test:e2e:report
```

## Directory structure

```
e2e/
├── fixtures/            # Optional API mocking helpers (legacy)
├── utils/               # Optional form helpers (legacy)
├── launcher.smoke.e2e.ts # Default smoke suite
└── README.md            # This file
```

Playwright is configured to run root `e2e/**` specs by default. Module-owned
E2E specs can be added under a future module directory when modules are
installed.

## Shell Smoke (`launcher.smoke.e2e.ts`)

Covers basic launcher rendering and shell navigation.

## Writing new tests

Add specs under `e2e/` and either extend `playwright.config.ts` `testMatch` or run a file explicitly:

```bash
npx playwright test e2e/your-suite.spec.ts
```

## Configuration

See `playwright.config.ts` for `baseURL`, browser projects, and `webServer` startup.

## Further reading

[Playwright documentation](https://playwright.dev)

