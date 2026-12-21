# Pare MCP Tools (Optional)

Pare MCP servers provide structured JSON output for common dev tools, reducing
token usage by up to 95%. They require Node.js >= 20 (npx) on the host and are
**entirely optional** — if unavailable, use standard shell commands instead.

## When Pare Tools Are Available

If tools prefixed `pare-*` appear in your available MCP tools, prefer them over
raw CLI commands via the shell:

- **Git**: `pare-git` (status, log, diff, branch, show, commit, push, pull) —
  up to 92% fewer tokens than shell `git`
- **Docker**: `pare-docker` (ps, build, logs, compose-up, compose-down) —
  up to 95% fewer tokens than shell `docker`
- **npm**: `pare-npm` (install, audit, outdated, list, run) —
  up to 83% fewer tokens than shell `npm`
- **Tests**: `pare-test` (run, coverage) —
  up to 80% fewer tokens than shell test commands

## When Pare Tools Are NOT Available

If `pare-*` tools do not appear in your available tools, fall back to standard
shell commands. This is expected when Node.js/npx is not installed on the host.

## When NOT to Use Pare

If your IDE provides **built-in structured tools** for file search, file reading,
or linting, continue using those. Built-in tools are already optimized and Pare
adds no value over them. Pare only replaces **shell-based dev tool operations**.

Run `/eval-dev-env` for IDE-specific recommendations on Pare configuration.
