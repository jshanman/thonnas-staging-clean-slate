# E2E Tests

End-to-end tests for the Thonnas CLI that validate complete workflows with real external dependencies.

## Directory Structure

```
test-workspace/                    # Root directory for all E2E test workspaces
├── module-ai-merge/              # Each test gets its own subdirectory
│   ├── .git/                      # Isolated git repository
│   ├── .thonnas/                  # Test packages and cache
│   └── components/                # Mock components
├── component-install/             # Another test's workspace (example)
│   └── ...
└── [other-test-name]/            # Pattern for additional tests
    └── ...
```

**Key Pattern**: Each E2E test uses `test-workspace/{test-name}/` for complete isolation. This allows:
- ✅ Parallel test execution (no conflicts)
- ✅ Isolated git repositories per test
- ✅ Easy cleanup (delete specific subdirectory)
- ✅ Better organization and debugging

## Available Tests

### `module-install-ai-merge.test.ts` ⚠️ CRITICAL

**Status**: ✅ Production-ready  
**Duration**: ~6-8 seconds  
**Dependencies**: Ollama + CodeLlama 7B

**What it tests:**
- Complete module installation workflow
- Package structure validation (tarball, manifest, patches)
- Component discovery and compatibility checking
- **4-tier AI merge system:**
  - Tier 1: `git apply` (clean merge)
  - Tier 2: `git apply --3way` (3-way merge)
  - Tier 3: AI smart patch (CodeLlama merge)
  - Tier 4: AI validation (verify merge quality)
- User code preservation during conflicts
- Cross-platform patch application

**Why it's critical:**
This test validates the CORE module installation + AI merge workflow. If this test breaks, the entire module ecosystem is compromised.

**Running the test:**
```bash
# Ensure Ollama is running with CodeLlama 7B
ollama pull codellama:7b

# Run the test
RUN_E2E_TESTS=true npm test -- test/e2e/module-install-ai-merge.test.ts
```

**Test workspace:**
- Location: `test-workspace/module-ai-merge/`
- Clean up: `rm -rf components/cli-node-thonnas-cli/test-workspace/module-ai-merge`
- Clean all: `rm -rf components/cli-node-thonnas-cli/test-workspace/`

---

### `module-workflow-feat-003.e2e.test.ts` (FEAT-003)

**Status**: ✅ Production-ready  
**Duration**: ~8–9 seconds  
**Dependencies**: None (temp dirs, no Docker/Ollama)

**What it tests (user story coverage):**
- **US-1 extract**: Extract populates module repo with module layout (positive); extract fails when target has dirty git (negative).
- **US-3 build**: Build from module repo produces dist (positive); build fails when module repo has uncommitted changes (negative).
- **US-4 validate**: Validate passes with README and rules (positive); fails when README or rules file missing (negative).
- **US-5 pack**: Pack produces tarball (positive); pack fails when no dist (negative).
- **US-6 dev-link**: dev-link creates worktree and symlinks (positive); dev-link fails without `--source` (negative).
- **US-7 dev-unlink**: dev-unlink restores after dev-link (positive); dev-unlink fails when no dev-link (negative).

**Running the test:**
```bash
RUN_E2E_TESTS=true npm test -- test/e2e/module-workflow-feat-003.e2e.test.ts
```

---

### `module-wiring-removal-ai.e2e.test.ts`

**Status**: ✅ Production-ready  
**Duration**: ~5–15 s (mock ~1 s; real Ollama ~4–12 s)  
**Dependencies**: None for mock; optional Ollama + codellama:7b for real-AI test

**What it tests:**
- **With mock AI** (no Ollama): `thonnas module build tm-example --ai-provider mock` produces a wiring patch that removes tm-example references; validates prompt/removal flow and patch format.
- **With real Ollama** (when available): Same build with `--ai-provider ollama-codellama:7b` produces a wiring patch; ensures wiring removal works with real AI and prompt templates.

**Fixtures:** `test/e2e/fixtures/module-wiring-removal/` (app.module with/without tm-example).

**Running the test:**
```bash
RUN_E2E_TESTS=true npm test -- test/e2e/module-wiring-removal-ai.e2e.test.ts
# With Ollama: RUN_E2E_TESTS=true OLLAMA_MODEL=codellama:7b npm test -- test/e2e/module-wiring-removal-ai.e2e.test.ts
```

---

### `module-full-pipeline-install.e2e.test.ts`

**Status**: ✅ Production-ready  
**Duration**: ~2–3 s  
**Dependencies**: None

**What it tests:**
- Full pipeline: **extract** (workspace → module repo) → **build** (mock AI) → **pack** → copy tarball to consumer `.thonnas/packages/mocks/@thonnas/` → **thonnas module install @thonnas/tm-example@0.0.1 --use-local-packages**.
- Asserts the built and packed module is installable and files land under the component.

**Running the test:**
```bash
RUN_E2E_TESTS=true npm test -- test/e2e/module-full-pipeline-install.e2e.test.ts
```

---

### `marketplace-install.test.ts` ⚠️ CRITICAL

**Status**: ✅ Production-ready  
**Duration**: ~23 seconds  
**Dependencies**: Docker (Verdaccio + Marketplace containers on `thonnas-network`)

**What it tests:**
- Full publish → marketplace → init → install pipeline with live Docker services
- Marketplace GET proxy returns package metadata without auth (AC-PM-2.4)
- 404 responses for non-existent packages (AC-PM-2.7)
- Tarball URL rewrite from Docker-internal to marketplace-compatible paths
- Mode enforcement: `thonnas install` rejects workspace mode (AC-PM-2.11)
- `thonnas init` + `thonnas install` full pipeline through marketplace (AC-PM-2.1, 2.3, 2.5)
- `--json` flag structured output for init, install success, and install error
- `PackageLoader` handles npm-style `package/` directory in tarballs
- `RegistryClient.downloadTarball()` transparently rewrites Docker-internal URLs

**Why it's critical:**
This test validates the CORE marketplace integration pipeline. It covers the entire flow from publishing a package to Verdaccio through the marketplace proxy to `thonnas install` consuming it. If this test breaks, the marketplace integration is compromised.

**Prerequisites:**
The test automatically checks for required Docker services at startup and fails with clear instructions if they're missing.

**Running the test:**
```bash
# Start Docker containers first:
docker run -d --name thonnas-dependency-manager-verdaccio \
  --network thonnas-network -p 4873:4873 \
  -v ./components/dependency-manager-verdaccio/config:/verdaccio/conf \
  container-orchestration-docker-compose-dependency-manager-verdaccio:latest

docker run -d --name thonnas-api-nest-thonnas-marketplace \
  --network thonnas-network -p 3003:3003 \
  -e VERDACCIO_INTERNAL_URL=http://thonnas-dependency-manager-verdaccio:4873 \
  -e JWT_SECRET=thonnas-marketplace-dev-secret -e JWT_EXPIRATION=1h \
  api-nest-thonnas-marketplace:latest

# Run the test:
RUN_E2E_TESTS=true npm test -- test/e2e/marketplace-install.test.ts
```

**Test workspace:**
- Location: `test-workspace/marketplace-install/`
- Clean up: `rm -rf components/cli-node-thonnas-cli/test-workspace/marketplace-install`

**Test cases (11):**

| # | Test | AC |
|---|------|-----|
| 1 | GET metadata without auth | AC-PM-2.4 |
| 2 | 404 for non-existent package | AC-PM-2.7 |
| 3 | Tarball URL points to Docker-internal | — |
| 4 | Install rejects workspace mode | AC-PM-2.11 |
| 5 | thonnas init creates project | AC-PM-1.1 |
| 6 | Full install pipeline | AC-PM-2.1, 2.3, 2.5 |
| 7 | init --json structured output | — |
| 8 | install --json error on workspace mode | — |
| 9 | install --json structured success | — |
| 10 | downloadTarball rewrites URL | AC-PM-2.3 |
| 11 | PackageLoader npm tarball fallback | — |

---

### `config-secrets-fixture.test.ts`

**Status**: ✅ Optional (skipped unless `RUN_E2E_TESTS=true`)  
**Duration**: ~10-15 seconds  
**Dependencies**: none (in-process stub `secrets_provider`)

**What it tests:**
- Installs a fixture component that declares `thonnas.secrets_provider` with `supportsEnv(["beta"])`.
- Runs `thonnas config setup --env beta` and `config resolve --env beta`.
- Verifies `.env.beta` and the stub store without `@aws-sdk/*` or LocalStack.

**Running the test:**
```bash
RUN_E2E_TESTS=true npm test -- test/e2e/config-secrets-fixture.test.ts
```

---

### `config-exports-resolution.test.ts`

**Status**: ✅ Production-ready  
**Duration**: ~3 seconds  
**Dependencies**: None (uses mock components)

**What it tests:**
- Config resolution writes exports to the exporter's `.env` file
- `thonnas config get` can resolve variables from component exports
- Module-level exports (nested `thonnas-config.json`) are discoverable
- Missing variables are correctly reported

**Use case:**
This test validates the config system features that enable db-migrate's `required_env` auto-resolution (FEAT-009). Migration scripts can declare environment variables in `thonnas-db.json`, and db-migrate auto-resolves them from the config system.

**Running the test:**
```bash
RUN_E2E_TESTS=true npm test -- test/e2e/config-exports-resolution.test.ts
```

**Test workspace:**
- Location: `test-workspace/config-exports-resolution/`
- Clean up: `rm -rf components/cli-node-thonnas-cli/test-workspace/config-exports-resolution`

---

## Creating New E2E Tests

### Step 1: Choose a Test Name

Pick a unique, descriptive name using kebab-case:
- ✅ Good: `component-install`, `dependency-resolution`, `version-conflict`
- ❌ Bad: `test1`, `my_test`, `TestCase`

### Step 2: Set Up Test Workspace

```typescript
import * as path from 'path';

// Define workspace pattern
const TEST_WORKSPACE_ROOT = path.join(__dirname, '../../test-workspace');
const TEST_NAME = 'your-test-name'; // Unique name for this test
const TEST_WORKSPACE = path.join(TEST_WORKSPACE_ROOT, TEST_NAME);
```

### Step 3: Clean Up Before Each Test

```typescript
beforeEach(async () => {
  // Clean up test workspace
  await fs.remove(TEST_WORKSPACE);
  await fs.ensureDir(TEST_WORKSPACE);
});

afterEach(async () => {
  // Preserve workspace for debugging
  console.log(`\n📁 Test workspace preserved: ${TEST_WORKSPACE}`);
  console.log(`   Clean up: rm -rf components/cli-node-thonnas-cli/test-workspace/${TEST_NAME}`);
  console.log(`   Clean all: rm -rf components/cli-node-thonnas-cli/test-workspace/\n`);
});
```

### Step 4: Initialize Git (if needed)

If your test needs git operations:

```typescript
function initGitRepo(dir: string) {
  execSync('git init', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.email "test@thonnas.dev"', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.name "Thonnas Test"', { cwd: dir, stdio: 'pipe' });
}

// In your test:
initGitRepo(TEST_WORKSPACE);
```

### Step 5: Skip Unless Explicitly Enabled

```typescript
const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

describeE2E('E2E: Your Test Name', () => {
  // ... your test
});
```

---

## Test Guidelines

### DO ✅

- **Use isolated workspaces**: Each test in `test-workspace/{test-name}/`
- **Clean up before tests**: Use `beforeEach` to ensure clean state
- **Preserve for debugging**: Keep workspace after test (manual cleanup)
- **Mock external services**: Create local mock packages, no real npm registry
- **Test realistic scenarios**: Use real package structures, not shortcuts
- **Add timeouts**: E2E tests can be slow (30-180 seconds)
- **Document requirements**: List external dependencies (Ollama, Docker, etc.)

### DON'T ❌

- **Don't share workspaces**: Each test must have its own subdirectory
- **Don't auto-delete**: Preserve workspace for post-test inspection
- **Don't skip validation**: Test all critical paths and edge cases
- **Don't use production data**: Always use mock data and packages
- **Don't assume state**: Clean workspace before each test run
- **Don't hardcode paths**: Use `path.join()` and constants

---

## Debugging E2E Tests

### Test Failed - What to Check?

1. **Workspace preserved**: Navigate to `test-workspace/{test-name}/`
2. **Check artifacts**:
   - Git status: `cd test-workspace/{test-name} && git status`
   - Packages: `ls -la test-workspace/{test-name}/.thonnas/packages/`
   - Components: `ls -la test-workspace/{test-name}/components/`
3. **Run CLI manually**:
   ```bash
   cd test-workspace/{test-name}
   node ../../dist/bin/thonnas.js [command] [options]
   ```
4. **Check logs**: Look for error messages in test output
5. **Verify dependencies**: Ensure external services are running

### Common Issues

**Issue**: Test times out  
**Fix**: Increase timeout in test declaration: `it('...', async () => { }, 180000)`

**Issue**: Git errors  
**Fix**: Ensure test workspace is initialized with git: `initGitRepo(TEST_WORKSPACE)`

**Issue**: File not found errors  
**Fix**: Check that mock packages have correct structure (see `module-install-ai-merge.test.ts` for example)

**Issue**: AI provider unavailable  
**Fix**: Start Ollama and pull required model: `ollama pull codellama:7b`

---

## Running E2E Tests in CI

### GitHub Actions Example

```yaml
name: E2E Tests

on: [push, pull_request]

jobs:
  e2e:
    runs-on: ubuntu-latest
    
    steps:
      - uses: actions/checkout@v3
      
      - name: Setup Node.js
        uses: actions/setup-node@v3
        with:
          node-version: '18'
      
      - name: Install Ollama
        run: |
          curl -fsSL https://ollama.ai/install.sh | sh
          ollama pull codellama:7b
      
      - name: Install dependencies
        run: npm ci
        working-directory: components/cli-node-thonnas-cli
      
      - name: Build CLI
        run: npm run build
        working-directory: components/cli-node-thonnas-cli
      
      - name: Run E2E Tests
        run: RUN_E2E_TESTS=true npm test -- test/e2e/
        working-directory: components/cli-node-thonnas-cli
        timeout-minutes: 15
      
      - name: Upload test workspace on failure
        if: failure()
        uses: actions/upload-artifact@v3
        with:
          name: test-workspace
          path: components/cli-node-thonnas-cli/test-workspace/
```

---

## Performance Benchmarks

| Test | Duration | AI Calls | Workspace Size |
|------|----------|----------|----------------|
| module-install-ai-merge | ~6-8s | 2 (Tier 3+4) | ~5 MB |

*Benchmarks with CodeLlama 7B on i7-12700K @ 3.6GHz*

---

## Future E2E Tests (Planned)

- [ ] `component-install.test.ts` - Component installation workflow
- [ ] `dependency-resolution.test.ts` - Complex dependency trees
- [ ] `version-conflict.test.ts` - Version conflict resolution
- [ ] `rollback-on-failure.test.ts` - Transaction rollback
- [ ] `parallel-install.test.ts` - Multiple packages simultaneously
- [ ] `ai-provider-comparison.test.ts` - Test different AI providers
- [ ] `network-failure.test.ts` - Handle network errors gracefully

---

## Questions?

If you're creating a new E2E test and need help, reference:
- **Best example**: `module-install-ai-merge.test.ts`
- **Pattern**: Isolated workspace in `test-workspace/{test-name}/`
- **Documentation**: This README.md

**Remember**: E2E tests are expensive (time + resources). Only add them for **critical workflows** that would break user experience if they fail.

