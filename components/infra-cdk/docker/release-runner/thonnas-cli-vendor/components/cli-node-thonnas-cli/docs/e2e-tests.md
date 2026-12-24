---
description: E2E test development pattern requiring README consultation for workspace isolation and parallel execution
globs: ["components/cli-node-thonnas-cli/**"]
---

# E2E Test Development Rules

## Rule: Read E2E README Before Test Work

**When creating or running E2E tests, ALWAYS read:** [`test/e2e/README.md`](../../test/e2e/README.md)

### Required Actions

**Before creating a new E2E test:**
1. Read `test/e2e/README.md` for the workspace pattern
2. Use subdirectory pattern: `test-workspace/{test-name}/`
3. Follow the template and guidelines exactly

**Before modifying existing E2E tests:**
1. Check `test/e2e/README.md` for current patterns
2. Verify workspace isolation is maintained
3. Ensure cleanup instructions are updated

**Before debugging E2E test failures:**
1. Check `test/e2e/README.md` debugging section
2. Inspect workspace: `test-workspace/{test-name}/`
3. Run CLI manually in workspace for diagnosis

### Critical Patterns (from README)

```typescript
// Required pattern for ALL E2E tests:
const TEST_WORKSPACE_ROOT = path.join(__dirname, '../../test-workspace');
const TEST_NAME = 'your-unique-test-name'; // kebab-case
const TEST_WORKSPACE = path.join(TEST_WORKSPACE_ROOT, TEST_NAME);
```

**Workspace structure:** `test-workspace/{test-name}/` enables parallel execution.

**Key principles:**
- ✅ Isolated workspaces per test
- ✅ Clean before each run (`beforeEach`)
- ✅ Preserve for debugging (don't auto-delete)
- ✅ Skip unless `RUN_E2E_TESTS=true`

### Non-Compliance = Broken Tests

❌ **DO NOT:**
- Create tests without reading README
- Share workspaces between tests
- Use `test-workspace/` directly (missing subdirectory)
- Auto-delete workspaces (prevents debugging)
- Run E2E tests without external dependencies ready

✅ **DO:**
- Read `test/e2e/README.md` first
- Use subdirectory pattern always
- Follow existing test examples
- Document external dependencies
- Preserve workspaces for inspection

---

**Reference:** `test/e2e/README.md` contains complete guidelines, examples, debugging tips, and CI/CD integration patterns.


