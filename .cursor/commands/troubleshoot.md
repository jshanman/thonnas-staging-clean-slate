---
description: Systematic diagnosis and resolution of issues in any component
---
# /troubleshoot - Systematic Diagnosis Command

Diagnose and resolve issues across any component using structured troubleshooting.

## Usage

```
/troubleshoot [component-name] [error-description]
```

If no component specified, attempt to identify the affected component from context.

## Execution Steps

### Step 1: Identify Affected Component(s)

1. **From arguments**: If user specified a component name, use it
2. **From context**: Check open files, recent errors, terminal output
3. **From error message**: Parse stack traces, log output for component indicators
4. **If unclear**: Ask the user which component is affected

### Step 2: Load Component Context

1. **Read component rule**: `.cursor/rules/{component}.mdc` (or find via `components/{component}/.rulesync/rules/`)
2. **Read component registry**: `.agents/memories/thonnas-component-registry.md`
   - Identify the component's type, strategies, and dependencies
3. **Read troubleshooting docs** (if they exist):
   - `components/{component}/docs/rules/{component}.troubleshooting.md`
   - `components/{component}/sdlc/coding.verify.md` (often has diagnostic steps)

### Step 3: Systematic Diagnosis

Follow this diagnostic decision tree:

**1. Container/Service Health**
- Is the service running? `docker compose ps {component}`
- Are there crash loops? `docker compose logs --tail=50 {component}`
- Is the health check passing? Check `docker inspect` for health status

**2. Dependencies**
- Are required dependencies running? (Check component registry for dependencies)
- Can the service reach its dependencies? (Database, Redis, MQTT, etc.)
- Are environment variables set correctly? Check `docker compose config`

**3. Configuration**
- Is `thonnas-config.json` valid? Run `thonnas config resolve --env development`
- Are secrets present in `thonnas-secrets.json`?
- Check generated `.env` files in `output/{env}/`

**4. Code-Level**
- Check recent changes: `git diff --stat HEAD~5`
- Look for TypeScript/Go compilation errors
- Check test output for failures

**5. Network/Ports**
- Are ports available? Check for conflicts
- Is the service accessible on its configured port?

### Step 4: Propose Fix

1. **Identify root cause** from diagnostic steps
2. **Propose specific fix** with code changes or configuration adjustments
3. **Include verification steps**: How to confirm the fix worked
4. **Document** any learnings for future reference

### Step 5: Verify Fix

1. Apply the proposed fix
2. Run verification steps
3. Confirm the issue is resolved
4. If not resolved, return to Step 3 with new information

## What This Command Does NOT Do

- Does not replace `/verify` for phase-level verification
- Does not create feature documentation
- Does not modify lifecycle state

