# Git Branch Protection Rules

**CRITICAL: These rules MUST be enforced before ANY file modifications.**

## Protected Branches

The following branches must NEVER have direct file modifications:
- `main` (production)
- `dev` (development integration)

## Allowed Branch Types

File modifications are ONLY permitted on:
- `feature/*` or `feat/*` - New features
- `bugfix/*` or `fix/*` - Bug fixes
- `hotfix/*` - Critical production fixes

## Branch Verification Protocol

**Before ANY file write/delete operation:**

1. Run `git branch --show-current`
2. If `main` or `dev` → **STOP IMMEDIATELY**, prompt the user to create/switch to the next feature branch (below)
3. If matches allowed patterns → proceed
4. If unclear → ask user to confirm

**If protected branch detected, display and prompt:**
```
PROTECTED BRANCH DETECTED: {branch_name}
File modifications not allowed on main/dev.

Next available feature branch: feature/FEAT-{nnn}

Create and switch with:
  git checkout -b feature/FEAT-{nnn}

How to compute {nnn}:
1. List `project/features/` for folders matching FEAT-{digits}
2. Take the highest number and add 1 (zero-pad to 3 digits)
3. If none exist, use FEAT-001

Ask the user to confirm, then create/switch to that branch before continuing.
```

## Read-Only Operations Always Allowed

Reading files, searching code, running tests, and git status checks are always permitted regardless of branch.

## Forbidden Git Operations

- **NEVER** run `git reset --hard` (destructive, loses work)
- **NEVER** run `git clean -fd` without explicit user request
- **ALWAYS** ask user to manually clean git state when needed
- **AVOID INTERACTIVE PAGERS**: Use `git --no-pager`, `--porcelain`, or `| cat`

## Commit Messages

Before writing a commit message, read `.agents/memories/sdlc-thonnas--commit.aggregate.md` (fallback: each installed package's `sdlc/commit.md`) and follow it.

## Safety Principles

- Check branch FIRST before any file changes
- NEVER assume current branch is safe
- PRIORITIZE codebase safety over task completion speed
- ENFORCE these rules consistently, every time

**GOLDEN RULE: NO FILE MODIFICATIONS ON MAIN OR DEV BRANCHES**
