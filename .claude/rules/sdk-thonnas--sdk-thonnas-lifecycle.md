# sdk-thonnas lifecycle (package authors)

Use these commands when you are **building a thonnas package to publish** (component, module, lib, or
strategy). For building an application project that *uses* packages, use the `sdlc-thonnas` commands
instead. Every stage command is prefixed `sdk-thonnas-`.

| Task | Command | Notes |
|---|---|---|
| Define package requirements | `/sdk-thonnas-plan-req` | feature.md; package-scoped journeys only |
| Review requirements | `/sdk-thonnas-plan-req-review` | inline; guideline checklist |
| Design architecture | `/sdk-thonnas-plan-arch` | strategy resolution first; logger/metrics/dynamic-params injection map |
| Review architecture | `/sdk-thonnas-plan-arch-review` | single pass |
| Plan tasks for phase N | `/sdk-thonnas-plan-tasks N` | tasks.md + tasks.verify.md |
| Review tasks for phase N | `/sdk-thonnas-plan-tasks-review N` | |
| Implement phase N | `/sdk-thonnas-code-it N` | change artifacts |
| Review code for phase N | `/sdk-thonnas-code-review N` | |
| Verify phase N | `/sdk-thonnas-verify N` | includes guideline gates |
| Capture learnings, update package prompts | `/sdk-thonnas-apply-learnings N` | |
| Publish | `/component-build-publish`, `/module-build-publish`, `/lib-build-publish` | existing sdk-thonnas commands |

State lives in `project/features/{FEAT-ID}/sessions/{session}/lifecycle.json` with
`metadata.lifecycle_flavor: "sdk-thonnas"` and a `command` field on each history entry. The guideline
catalog is `sdk-thonnas-package-guidelines.md`.
