# Upgrade Intent: v1.0.0 → v2.0.0

This upgrade adds new features while preserving existing functionality:

## Changes:
1. **src/index.ts**: Update version number, add new exports
2. **src/config.ts**: Add new `features` configuration option
3. **src/utils.ts**: NEW FILE - Add utility functions

## Compatibility:
- Preserves user customizations in config
- Backward compatible exports
- Non-breaking changes

## AI Guidance:
- PRESERVE any user modifications to config.ts
- APPEND new exports to index.ts (don't remove existing ones)
- CREATE utils.ts as new file


