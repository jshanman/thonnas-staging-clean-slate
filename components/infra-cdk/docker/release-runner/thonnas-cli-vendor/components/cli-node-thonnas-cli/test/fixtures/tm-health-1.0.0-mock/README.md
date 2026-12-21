# TM-Health Mock Package Fixture

This is a pre-built mock package for E2E testing of the 4-tier AI merge system.

## Contents

- `tm-health-1.0.0.tgz` - Tarball containing module files and patches
- `tm-health-1.0.0.meta.json` - Package metadata with checksums

## Usage

The E2E test (`test/e2e/module-install-ai-merge.test.ts`) copies these files to the test workspace to simulate a real package installation scenario.

## Regenerating

If you need to regenerate this fixture:

1. Create a component with tm-health module installed
2. Run `thonnas module create tm-health`
3. Copy the generated `.tgz` and `.meta.json` files here
4. Rename to remove the `@thonnas/` prefix for simplicity


