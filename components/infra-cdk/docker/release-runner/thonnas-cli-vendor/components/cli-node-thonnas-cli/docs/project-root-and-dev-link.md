# Thonnas CLI: How projectRoot Is Chosen and Passed (External Contract)

Use this in a project (e.g. another Cursor window) that **does not** have the Thonnas CLI source. It describes how the CLI decides "project root" and what your scripts or embedded providers (e.g. config-thonnas) see. When **dev-link** is used, commands often run in the wrong scope; this doc explains why and how to fix it.

---

## Summary

- **Project root** = the Thonnas project directory (monorepo root with `.thonnas` and `components/`). The CLI never accepts a `--project-root` flag or env override; it infers the root from **the directory you run `thonnas` from** (current working directory).
- With **dev-link**, the intended project is the **target repo** (where the symlink lives in `components/`). You must run `thonnas` from that repo. If you run it from inside the worktree, the CLI will treat the worktree as the project and scope will be wrong.

---

## How the CLI Infers projectRoot

- When you run `thonnas <command>`, the CLI infers the project root by **walking up** from your current working directory until it finds a directory that has:
  - **Preferred:** both `.thonnas` and a direct `components/` child, or
  - **Otherwise:** `.thonnas`, or else a `components/` directory, or else it stops at your cwd.
- So **the only input** that determines project root is **where you run `thonnas`** (cwd). There is no CLI flag or environment variable to override it.

---

## What Your Code Sees: Scripts vs Embedded Providers

### 1. `thonnas build` (orchestrated build)

- The CLI infers project root the same way as other commands (walk up from cwd), discovers components/modules under that root, and runs each `scripts/build.sh` it finds.
- **How each build script is run:** Same as **`thonnas run`** for environment:
  - **Working directory:** The CLI runs the script with **cwd set to that component or module directory** (e.g. `components/my-component` or `components/my-component/modules/tm-foo`). So inside `scripts/build.sh`, the process is inside the component/module folder, not the repo root.
  - **Environment:** The CLI passes through the existing environment, sets **`THONNAS_ENV`** (e.g. `development`), and sets **`THONNAS_PROJECT_ROOT`** to the inferred project root (same value as for `thonnas run`). Your script can use **`THONNAS_PROJECT_ROOT`** for the project root.

### 2. `thonnas run <script>`

- The CLI runs your project script (from each relevant `thonnas-package.json`) in a shell.
- **Working directory:** The directory of that package (project root, component folder, or module folder). With **`--component`** / **`--module`**, only that package runs.
- **Environment:** The CLI sets **`THONNAS_PROJECT_ROOT`** to the inferred Thonnas project root (walk-up from cwd, same as other commands). It also sets **`THONNAS_CLI_VERSION`**.

### 3. Infra providers (e.g. `thonnas infra plan` / `apply`)

- The CLI discovers infra provider components and runs their npm scripts (e.g. plan, apply).
- **Working directory:** The CLI runs the provider script with **cwd set to the infra component directory** (e.g. `components/infra-cdk`).
- **Project root:** The CLI passes the project root as a **CLI argument**: **`--project-root <absolute-path>`** (same name as the config handler **`projectRoot`** and the env var **`THONNAS_PROJECT_ROOT`**). Your infra provider must parse **`--project-root`** and use that path as the project root for all path resolution. If the provider spawns CDK or other tools, it can set **`THONNAS_PROJECT_ROOT`** in the environment or pass the path via context (e.g. CDK context key **`ThonnasProjectRoot`**) so stacks see the same root.

### 4. Config implementation (e.g. config-thonnas) when invoked by the CLI

- When you run `thonnas config resolve` (or apply, setup, get, etc.), the CLI loads the configured config implementation (e.g. config-thonnas) and calls its handler.
- **What the handler receives:** The CLI passes a **context/payload** object that includes **`projectRoot`** (absolute path to the Thonnas project root). So when the CLI invokes config-thonnas, the handler always receives **`projectRoot`** in that context; it should use it for all paths (e.g. `thonnas-package.json`, `components/`, etc.).
- If you invoke config-thonnas (or equivalent logic) from **outside** the CLI (e.g. from another Node process or tool), that caller must pass the **same** project root in the same way. The CLI does not expose a way to "ask" for project root; it only passes it when it runs the config command.

---

## dev-link and Wrong projectRoot

- **dev-link** can point a component in your project at a worktree (e.g. `components/cli-node-thonnas-cli` → `../worktrees/cli-node-thonnas-cli-<project>`). The **project** you care about is the repo that contains this `components/` tree (the **target repo**). The worktree is just where the component code lives.
- **If you run `thonnas` from inside the worktree** (e.g. you opened the worktree in your IDE and run commands there):
  - The CLI infers project root by walking up from **that** cwd. The worktree often has the same layout (e.g. `components/`, maybe `.thonnas`), so the inferred root becomes the **worktree root**, not the target repo.
  - Then: infra and config use that (wrong) root; `thonnas build` discovers components under the worktree; `thonnas run` sets `THONNAS_PROJECT_ROOT` to the worktree. So everything is scoped to the worktree instead of the target project.
- **Fix:** Run **all** `thonnas` commands from the **target repo** (the repo that has the symlink in `components/`), or from a subdirectory of it. Then the inferred project root is the target repo and scripts/providers see the correct scope.

---

## What to Do in Your Project / Other Window

1. **Run thonnas from the target repo.**  
   Always `cd` to the repo that contains the dev-linked component (the one with the real `components/` and the symlink), then run:
   - `thonnas build`
   - `thonnas infra plan --env dev`
   - `thonnas config resolve`
   - etc.
2. **Avoid running thonnas with cwd inside the worktree** if you want to operate on the target project. Running from the worktree makes the CLI treat the worktree as the project.
3. **If your code invokes config-thonnas (or similar) without going through the CLI:** Your code must supply the **target repo root** as **`projectRoot`** in the same context shape the CLI uses, so that paths like `thonnas-package.json` and `components/config-thonnas` resolve under the target repo, not the worktree.
4. **In `scripts/build.sh`:** The CLI sets **`THONNAS_PROJECT_ROOT`** (same as for `thonnas run`). Use it for the project root when needed.
5. **In infra provider scripts:** Always read **`--project-root`** from the arguments and use that as the project root. When spawning CDK or other processes, set **`THONNAS_PROJECT_ROOT`** or pass the path (e.g. CDK context **`ThonnasProjectRoot`**) so it stays consistent.

---

## Quick Reference (No CLI Source)

| Invocation | How project root is determined | What your code gets |
|------------|--------------------------------|---------------------|
| Any `thonnas` command | Walk up from **cwd** to find `.thonnas` / `components/` | No override; cwd at invoke time only |
| `thonnas build` (each `scripts/build.sh`) | Same cwd-based inference | **cwd** = component/module dir; **env:** `THONNAS_ENV`, **`THONNAS_PROJECT_ROOT`** (same as run) |
| `thonnas run <script>` | Same cwd-based inference | **cwd** = where you ran thonnas; **env:** `THONNAS_PROJECT_ROOT` = that cwd, `THONNAS_CLI_VERSION` |
| `thonnas infra plan/apply` (provider script) | Same cwd-based inference | **cwd** = infra component dir; **args:** **`--project-root`** `<path>` (use as project root; align with `THONNAS_PROJECT_ROOT` / context `projectRoot`) |
| `thonnas config resolve` etc. (config-thonnas) | Same cwd-based inference | **context.projectRoot** = inferred project root (use for all paths) |
| dev-link: wrong scope | You ran thonnas from the worktree | CLI infers worktree as project → fix by running thonnas from **target repo** |

