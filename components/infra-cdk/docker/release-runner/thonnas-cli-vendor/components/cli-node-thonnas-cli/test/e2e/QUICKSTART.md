# E2E Testing Quick Start

## Prerequisites

Most E2E suites are **skipped by default**. Enable them with:

```bash
export RUN_E2E_TESTS=true   # Git Bash / Linux / macOS
# PowerShell: $env:RUN_E2E_TESTS="true"
```

From `components/cli-node-thonnas-cli/`:

```bash
npm install
```

## Fast path (no Ollama)

Runs mock-host-provider tests and other non-Ollama suites:

```bash
RUN_E2E_TESTS=true npm run test:e2e
```

**Recommended first target** — install AI merge with bootstrapped mock lib:

```bash
RUN_E2E_TESTS=true npm test -- test/e2e/install-command-ai-merge.test.ts
```

## Live Ollama (optional)

1. Start Ollama and pull a model:

```bash
ollama pull codellama:7b
```

2. Run a live merge test:

```bash
RUN_E2E_TESTS=true OLLAMA_MODEL=codellama:7b npm test -- test/e2e/module-install-ai-merge.test.ts
```

Availability is probed via `test/e2e/helpers/ollama-availability.ts`; tests skip with a clear message if Ollama or the model is missing.

## Run individual suites

```bash
RUN_E2E_TESTS=true npm test -- test/e2e/module-workflow-feat-003.e2e.test.ts
RUN_E2E_TESTS=true npm test -- test/e2e/pb-buddy-stacked-wiring.e2e.test.ts
```

## Troubleshooting

### Tests skipped entirely

Set `RUN_E2E_TESTS=true`.

### Ollama live tests skipped

```bash
curl http://localhost:11434/api/tags
ollama list
ollama pull codellama:7b
```

### Timeouts on live AI

```bash
npm test -- test/e2e/module-install-ai-merge.test.ts --testTimeout=180000
```

## Full documentation

See `test/e2e/README.md` and `test/e2e/E2E-TEST-SCENARIOS.md`.

