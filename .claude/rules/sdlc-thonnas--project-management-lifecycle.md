# Lifecycle-First Development

Every chat session SHOULD use at least one lifecycle command to ensure proper context loading. Match your task to the right command:

## Available Commands

| Task | Command | What Gets Loaded |
|------|---------|-----------------|
| Initialize project (scope, north star, plan) | `/init` | Project plan + AI-context summary |
| Define requirements | `/plan-req` | Requirements draft aggregate |
| Review requirements | `/plan-req-review` | Requirements review aggregate (inline; sidecar opt-in) |
| Design architecture | `/plan-arch` | All 3 registries + architecture aggregate |
| Review architecture | `/plan-arch-review` | Architecture review aggregate (inline; sidecar opt-in) |
| Install planned marketplace deps | `/plan-install-deps` | Approved packages + post-install inventory |
| Plan tasks for phase N | `/plan-tasks N` | Tasks aggregate + module registry |
| Review tasks for phase N | `/plan-tasks-review N` | Tasks review aggregate (inline; sidecar opt-in) |
| Implement phase N | `/code-it N` | Coding draft aggregate + task file |
| Review code for phase N | `/code-review N` | Coding review aggregate + change artifacts (inline; sidecar opt-in) |
| Verify phase N | `/verify N` | Verification tasks + build/test (+ journey impact and coverage gates) |
| Capture learnings from phase N (consumer) | `/apply-learnings N` | Learnings + Prompt Improvement Brief (MCP/queue) |
| Apply learnings in package source (author) | `/author-apply-learnings N` | Brief + steward agent / prompt edits + `thonnas ai sync` |
| Publish (bootstrap pipeline identity, verify secrets for every deploy env, open PR) | `/publish` | Component `publish.md` prompts |
| Troubleshoot issues | `/troubleshoot` | Component diagnostics + troubleshooting guides |
| Explore codebase | `/explore` | Registries + architecture docs |
| Derive journeys / use cases from existing code | `/derive-journeys` | `journey-derivation` rule + `thonnas journeys validate`/`impact` |

## Ad-Hoc Work

If no lifecycle command fits, read the relevant registry on demand:
- **Components:** `.agents/memories/thonnas-component-registry.md`
- **Modules:** `.agents/memories/thonnas-module-registry.md`
- **Strategies:** `.agents/memories/thonnas-strategy-registry.md`
