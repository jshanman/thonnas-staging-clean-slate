# Config Aggregation Git Hooks

## Overview

Git pre-commit hooks automatically aggregate module configurations when you commit changes to any `module.config.json` file. That refreshes **`default.json`** and **`custom-environment-variables.json`** locally; both are **gitignored** generated outputs (run `npm run config:aggregate` after clone or when module configs change if you are not using the hook).

## How It Works

### Automatic Workflow

1. **You modify a module config:**
   ```bash
   vi src/modules/auth/module.config.json
   ```

2. **You stage and commit:**
   ```bash
   git add src/modules/auth/module.config.json
   git commit -m "Update JWT expiration"
   ```

3. **Pre-commit hook runs automatically:**
   - Detects module config changes
   - Runs `npm run config:aggregate`
   - Refreshes `config/default.json` and `config/custom-environment-variables.json` on disk (ignored by git)

4. **Result:**
   Your commit contains:
   - ✅ `src/modules/auth/module.config.json` (your changes)
   - Locally regenerated `config/default.json` and `config/custom-environment-variables.json` for node-config at dev/test/runtime (not committed)
   - ✅ Nothing else to hand-edit. Once aggregation has run you consume values with `configService.get('auth.jwt.secret')`.

### What Files Trigger the Hook

The root Husky hook monitors:
- `components/api-nest/src/modules/**/module.config.json`
- `components/api-nest/src/modules/**/thonnas-config.json`

### What files get updated

When triggered, these files are regenerated locally (gitignored):

1. `components/api-nest/config/default.json`
2. `components/api-nest/config/custom-environment-variables.json`

## Setup

### First Time Setup

After cloning the repo:

```bash
# Install dependencies (includes husky)
npm install

# Husky hooks are automatically installed via prepare script
```

### Verify Setup

```bash
# Check if pre-commit hook exists
ls -la .git/hooks/pre-commit

# Should show a symlink to .husky/pre-commit
```

## Usage Examples

### Example 1: Add New Module Config

```bash
# Create new module config
cat > components/api-nest/src/modules/payment/module.config.json << 'EOF'
{
  "config": {
    "stripe": {
      "apiKey": null,
      "webhookSecret": null
    }
  },
  "exports": [
    {
      "name": "STRIPE_API_KEY",
      "selfImportPath": "stripe.apiKey"
    },
    {
      "name": "STRIPE_WEBHOOK_SECRET",
      "selfImportPath": "stripe.webhookSecret"
    }
  ]
}
EOF

# Stage and commit
git add components/api-nest/src/modules/payment/module.config.json
git commit -m "Add payment module config"

# Pre-commit hook automatically:
# 1. Detects module.config.json change
# 2. Runs aggregation
# 3. Updates default.json with payment config
# 4. Updates custom-environment-variables.json with STRIPE_* mappings inferred from exports
# 5. Stages all updated files
# 6. Commits everything together
```

### Example 2: Update Existing Module Config

```bash
# Edit auth module config
vi components/api-nest/src/modules/auth/module.config.json
# Change JWT expiration from "15m" to "30m"

# Commit the change
git add components/api-nest/src/modules/auth/module.config.json
git commit -m "Increase JWT expiration to 30 minutes"

# Hook runs automatically and includes updated default.json
```

### Example 3: Multiple Module Changes

```bash
# Modify multiple module configs
vi components/api-nest/src/modules/auth/module.config.json
vi components/api-nest/src/modules/email/module.config.json

# Stage all changes
git add components/api-nest/src/modules/auth/module.config.json
git add components/api-nest/src/modules/email/module.config.json

# Single commit
git commit -m "Update auth and email configs"

# Hook detects both files, runs once, updates config files
```

## Bypass Hook (Emergency Only)

⚠️ **Warning**: Bypassing the hook will cause config files to be out of sync!

```bash
# Skip all hooks (not recommended)
git commit --no-verify -m "Emergency commit"

# If you do this, manually run aggregation later:
cd api && npm run config:aggregate
```

## Troubleshooting

### Hook Not Running

**Symptom**: Committing module configs but hook doesn't run

**Solution**:
```bash
# Reinstall hooks
npm run prepare

# Verify hook exists
cat .git/hooks/pre-commit
```

### Permission Denied (Linux/Mac)

**Symptom**: `permission denied: .husky/pre-commit`

**Solution**:
```bash
chmod +x .husky/pre-commit
chmod +x .husky/pre-commit.js
chmod +x .husky/_/husky.sh
```

### Node.js Not Found

**Symptom**: `node: command not found`

**Solution**:
```bash
# Verify Node.js is installed and in PATH
node --version  # Should show v18 or higher
npm --version

# If not installed, install Node.js
# https://nodejs.org/
```

### Aggregation Script Fails

**Symptom**: Hook runs but aggregation fails

**Possible Causes**:
1. **Invalid JSON** in module.config.json
   ```bash
   # Validate JSON syntax
   cat components/api-nest/src/modules/auth/module.config.json | jq .
   ```

2. **Missing dependencies**
   ```bash
   cd components/api-nest && npm install
   ```

3. **TypeScript compilation error**
   ```bash
   cd components/api-nest && npx ts-node scripts/aggregate-module-configs.ts
   # Check error output
   ```

### Generated configs look wrong locally

**Symptom**: After changing a module config, `default.json` still looks stale

**Solution**:
```bash
cd components/api-nest
npm run config:aggregate
```

## Manual Aggregation

If you need to run aggregation outside of commits:

```bash
cd components/api-nest
npm run config:aggregate

# Or individual scripts
npm run config:aggregate:defaults
npm run config:aggregate:env-mappings
```

## CI/CD Considerations

### Pre-Build Check

In your CI pipeline, verify configs are aggregated:

```yaml
# .github/workflows/ci.yml
- name: Check config aggregation
  run: |
    cd api
    npm run config:aggregate
    # Fail if files changed (means dev didn't run hook)
    git diff --exit-code config/default.json config/custom-environment-variables.json
```

### Build Process

The aggregation also runs during build:

```json
{
  "scripts": {
    "prebuild": "npm run config:aggregate && npm run i18n:generate",
    "build": "nest build"
  }
}
```

So even if the hook is bypassed, configs will be correct in the build.

## Best Practices

### DO:
- ✅ Let the hook run automatically
- ✅ Review staged config files before committing
- ✅ Commit module configs and aggregated files together
- ✅ Run `npm run config:aggregate` if you bypass the hook
- ✅ Read values via `ThonnasConfigService.get('<namespace>.<key>')`—no manual TypeScript interfaces required

### DON'T:
- ❌ Manually edit `default.json` or `custom-environment-variables.json` for module configs
- ❌ Bypass the hook unless absolutely necessary
- ❌ Commit module configs without updated aggregated files
- ❌ Add config files to `.gitignore` (they should be in repo)

## How to Disable Hooks Temporarily

If working on hook development:

```bash
# Disable hooks for current session
export HUSKY=0

# Re-enable
unset HUSKY
```

## Related Documentation

- [Module Config Pattern](MODULE_CONFIG_PATTERN.md) - How to create module configs
- [Husky Setup](../../.husky/README.md) - Git hooks configuration
- [Config Aggregation Scripts](../scripts/) - Script documentation


