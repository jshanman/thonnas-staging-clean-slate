---
description: >-
  Install marketplace modules/components approved by architecture review, then
  return for a second arch review
---
# /plan-install-deps - Install Planned Marketplace Dependencies

Install the marketplace modules (and their component dependencies) approved during the **first** `/plan-arch-review`, sync AI rules, inventory residual work vs requirements, then hand off to a **second** `/plan-arch-review`.

## Workflow Position

```
/plan-arch
     ↓
/plan-arch-review          # 1st pass — approve marketplace picks
     ↓
[/plan-install-deps] ←── YOU ARE HERE
     ↓
git commit (deps installed)
     ↓
/plan-arch-review          # 2nd pass — with newly installed package rules
     ↓
/plan-tasks
```

## Prerequisites

- `feature.design.md` exists (from `/plan-arch`)
- First `/plan-arch-review` is complete (`stages["planning.architecture"].review.passes_completed >= 1` or equivalent history)
- `metadata.marketplace_installs_pending` is a non-empty array of package names (e.g. `["@thonnas/tm-user-count"]`)
- `stages["planning.install_deps"].status` is `not_started` or `in_progress` (not already `complete` / `skipped`)
- Must be on a valid development branch (`feature/*`, `feat/*`, `bugfix/*`, `hotfix/*`, `fix/*`)

If there are **no** pending marketplace installs, **STOP** and tell the user to run `/plan-tasks` (or `/plan-arch-review` if a second pass is still required for other reasons). Do not invent packages to install.

## Model preference (attempt to influence)

Read `components/ai-runner-thonnas/src/modules/tm-session-lifecycle/thonnas-config.json` if present. If `config.default.review_stage_overrides` or lifecycle stage providers mention architecture / install stages, suggest that model. Tools may ignore this.

## Execution Steps

### Step 0: Branch and session

1. Run `git branch --show-current`. If `main` or `dev`, **STOP** and ask the user to switch to a feature branch.
2. Locate the active session: `project/features/{FEAT-ID}/sessions/*/lifecycle.json` (most recently updated with architecture drafted/reviewed).
3. Read `lifecycle.json` and `feature.design.md`.

### Step 1: Soft enforcement

1. Confirm first arch review completed (`passes_completed >= 1` **or** `review.status === "complete"` with install still pending).
2. Confirm `metadata.marketplace_installs_pending` is non-empty.
3. If prerequisites fail, warn and refuse unless the user explicitly overrides (log a deviation).

### Step 2: Require a clean git working tree

Run `git status --porcelain` (or equivalent).

**If the working tree is not clean:**

1. **Lifecycle-only dirty (allowed):** If **every** dirty path is a feature-session `lifecycle.json` (under `project/features/*/sessions/*/lifecycle.json`) — typically left by this command’s own earlier lifecycle write or a prior partial `/plan-install-deps` run — **do not stop**. Commit those lifecycle-only changes so the tree is clean, then continue:

```bash
git add project/features/*/sessions/*/lifecycle.json
git status
git commit -m "$(cat <<'EOF'
chore: lifecycle checkpoint for plan-install-deps

Commit lifecycle-only dirty state so install can proceed on a clean tree.
EOF
)"
```

   Only use this exception when **no other** files are dirty. If `git status` still shows non-lifecycle changes after staging lifecycle files, fall through to the stop/yolo rules below.

2. **Normal mode (default):** **STOP**. Do not modify `thonnas-package.json` or run install. Prompt the user to commit, stash, or otherwise resolve the dirty state, then re-run `/plan-install-deps`.
3. **Yolo mode only** (this command is being driven by `/yolo`, or the user explicitly said to run in yolo mode): create a commit of the current dirty state first (use a clear message such as `chore: checkpoint before plan-install-deps`), then continue. Do not invent unrelated file edits just to force a commit.

**Only proceed with install steps once `git status` is clean** (or after a lifecycle-only / yolo pre-commit above).

### Step 3: Update lifecycle (start)

**⚠️ CRITICAL: Read the EXISTING `lifecycle.json` first, then update these fields while preserving ALL other fields. Write the COMPLETE file back. Stage keys use dot-notation.**

1. Set `updated_at` to current ISO timestamp
2. Set `stage.current` to `"planning.install_deps"`
3. Set `stages["planning.install_deps"]` to in progress, e.g.:

```json
"planning.install_deps": {
  "status": "in_progress",
  "started_at": "{ISO-timestamp}",
  "packages": [],
  "review": { "status": "not_started" }
}
```

4. Append history:

```json
{
  "timestamp": "{ISO-timestamp}",
  "stage": "planning.install_deps",
  "action": "install_started",
  "actor": "chat"
}
```

5. **Re-clean after this write:** Updating `lifecycle.json` dirties git. Before Step 4 (`thonnas install` preflight expects a clean tree), if `git status --porcelain` shows **only** that session `lifecycle.json` (and no other paths), commit it with the same lifecycle-checkpoint message as in Step 2, then continue. If other files are also dirty, **STOP** (or yolo-commit per Step 2) — do not run install on a mixed dirty tree.

### Step 4: Declare packages and run `thonnas install`

1. Open the **project root** `thonnas-package.json`.
2. Add **only** the discovered matching module(s) and/or component(s) from `metadata.marketplace_installs_pending` to root `"dependencies"` (npm-style names such as `"@thonnas/tm-user-count": "^x.y.z"` — use the version from the design/marketplace recommendation when known, otherwise a sensible caret range from marketplace metadata).
3. **Do not** manually add that package’s own dependencies (nested modules/components) alongside it in the root file. Transitive deps are inferred during install.
4. From the project root, run:

```bash
thonnas install --ai-provider inline
```

Use **`--ai-provider inline`** because this skill already runs inside a host AI agent — do not spawn a nested live AI merge provider for patch application.

5. After install completes, ensure `thonnas ai sync` has run (install usually runs it quietly; run manually if skipped).

If install fails:

1. **Do not git commit** the failed/partial tree as a success checkpoint
2. Report the failure
3. Leave `planning.install_deps.status` as `in_progress` (or record failure in history)
4. Instruct the user to fix forward or reset to the pre-install clean commit

### Step 5: Residual / gap inventory

Compare installed module/component code and wiring against `feature.md` acceptance criteria and the Selection Decision Table in `feature.design.md`.

Write or update a short inventory in the session folder, e.g. `changes/planning.install_deps.inventory.md`:

- **Covered by install:** ACs / capabilities satisfied by installed packages
- **Residual work:** wiring, config, secrets, UI placement, verification only — **not** re-implementing module internals
- **Out of scope / deferred:** anything still custom

Optionally add a brief “Post-install residual work” subsection to `feature.design.md` if that helps `/plan-tasks`.

### Step 6: Update lifecycle (complete)

1. Set `stages["planning.install_deps"].status` to `"complete"`
2. Set `completed_at`, and `packages` to the list actually installed
3. Set `metadata.marketplace_installs_pending` to `[]`
4. Optionally set `metadata.marketplace_installs_completed` to the installed list
5. Append history `install_completed`

### Step 7: Git commit (required checkpoint)

Create a git commit for the install + sync + inventory (not for unrelated files):

```bash
git add -A
git status
git commit -m "$(cat <<'EOF'
chore: install planned marketplace dependencies

Checkpoint after /plan-install-deps for clean rollback before the second /plan-arch-review.
EOF
)"
```

If there is nothing to commit, note that and continue.

### Step 8: Next steps

```
✅ Planned dependencies installed.

📦 Packages: {list}
📄 Inventory: changes/planning.install_deps.inventory.md (or equivalent)

🚀 Next Steps:
1. Run `/plan-arch-review` again (2nd pass) so newly installed component/module rules apply
2. Then run `/plan-tasks` for residual work only

Session: {session-path}
```

## What This Command Does NOT Do

- ❌ Approve architecture (that's `/plan-arch-review`)
- ❌ Generate full greenfield implementation tasks (that's `/plan-tasks` after the 2nd review)
- ❌ Skip the second `/plan-arch-review`
- ❌ Commit a half-failed install
- ❌ Flatten transitive module/component deps into root `thonnas-package.json` (only declare the selected top-level matches; let `thonnas install` infer the rest)
- ❌ Proceed on a dirty git tree in normal mode when non-lifecycle files are dirty (stop and ask the user; yolo may auto-commit first). Lifecycle-only dirty `lifecycle.json` from this command may be committed to re-clean before install.
