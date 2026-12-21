# Strategy: config.guide-verify — cli-node-thonnas-cli

## Overview

`config.guide-verify` lets a package tell people (and AI agents) how to obtain each
user-provided config value or secret, and how to check that it works. The CLI reads
the declarations from `thonnas-config.json` and `thonnas-secrets.json`, validates
them, and surfaces them during `thonnas config setup`.

## Contract Surface (owned by the CLI)

| Field | Where | Meaning |
|---|---|---|
| `guide` | `exports[]` / `internal[]` entry with a user-provided source | Markdown file (path relative to the declaring package) explaining how to get the value |
| `verify` | same | Script path, or `{ script, timeoutSeconds }`; run by `thonnas config doctor` and offered after entry by `config setup` |

Rules:

- Paths are package-relative; absolute paths, drive letters and `..` segments are rejected by the schemas and by `src/lib/guide-verify.ts`.
- The three fields are not allowed on `generated` or `imported` entries.
- Verify scripts end in `.js`, `.cjs`, `.mjs` (run with node) or `.sh` (run with bash).
- Verify contract: values arrive as environment variables, never argv; exit `0` valid, `1` invalid, `2` (or timeout / any other code) could not verify; first stdout line is a short message, with secret values redacted by the runner; never print secret values. A script runs only after the user trusts it for the project (`.thonnas/trusted-verify.json`, pinned by SHA-256).
- Guides must say values are kept by "your project's active secret manager" and never instruct users to write secrets into `.env` files.

## Where it is enforced

| Concern | Location |
|---|---|
| Schema fields | `src/config/schemas/thonnas-config.schema.json`, `thonnas-secrets.schema.json` |
| Shared helpers and reference checker | `src/lib/guide-verify.ts` |
| `validate-metadata [--require-guide]` | `src/config/cli/validate-metadata.ts` |
| Publish-time rule `guide-verify-references` | `src/lib/package-validator.ts` |
| Setup surfacing (`Guide:` line, `g` to print, `See guide:` in errors) | `src/config/cli/handlers.ts` |
| Runner, redaction, grouping, trust | `src/config/verify/` |
| `config doctor` | `src/config/doctor/`, `src/commands/config/config-command.ts` |
| Post-entry verify in setup | `src/config/cli/verify-after-setup.ts` |

