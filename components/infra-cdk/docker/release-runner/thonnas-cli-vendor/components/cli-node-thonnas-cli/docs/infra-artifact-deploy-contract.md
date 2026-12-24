# Infra artifact deploy contract (for infra-cdk)

Infra-cdk must be **component-agnostic**: no hardcoded artifact names or component keys (e.g. no `thonnas-cli` in infra-cdk code). Behavior is driven only by each component's `thonnas-infra.json` and env.

## Source of truth

- **Per-component:** `components/<component>/thonnas-infra.json`
- **Per-env:** `env.strategies.artifactDeploy.extras` (e.g. `beta.strategies.artifactDeploy.extras`)

## Extras used by infra-cdk

| Field              | Meaning |
|--------------------|--------|
| `artifactPath`     | Single path template: `{{repo_root}}`, `{{version}}`, optional `{{platform}}`, `{{arch}}`. Resolve with component's version (from `versionMatch` when set, or from a default source). Ignored when `artifactPaths` is set. |
| `artifactPaths`     | Array of path templates. When set, infra-cdk resolves each template (same placeholders as `artifactPath`) and uploads all resolved files. Use for multiple artifacts (e.g. SEA binaries + source tarball). |
| `bucket`           | S3 bucket name (e.g. `sea.thonnas.parfiamlabs.com`). Must match website bucket when shared. |
| `prefix`           | S3 key prefix (e.g. `beta`). Keys are `{prefix}/{version}/...` and `{prefix}/latest/...`. |
| `set_latest_link`  | If true, post-deploy copies versioned artifacts to `{prefix}/latest/...` (overwritten each deploy). Install script uses `latest` as version to download from that path; no JSON in S3. |
| `versionMatch`     | Optional. When set, version is read from a file under the component root. Shape: `{ "versionFile": "<path>", "versionField": "<field>" }`. Path is relative to component root (e.g. `thonnas-package.json`). Only artifacts whose path matches this version are uploaded. When unset, infra-cdk uses its default version source and upload behavior. |

## Upload rules

1. **Single version:** Use exactly one version per deploy. When `versionMatch` is set, read version from the specified file/field under the component root and upload only artifacts matching that version. When `versionMatch` is unset, use the default version source and upload behavior.
2. **Template-only paths:** Only upload files that match the **resolved** path template for that single version. Do **not** glob-upload all files matching a broad pattern (e.g. do not upload every `*-*-*-*` in the directory).
3. **Multi-artifact (platform/arch):** If the template contains `{{platform}}` and `{{arch}}`, expand over the fixed set of pairs (e.g. linux-x64, darwin-x64, darwin-arm64, win32-x64), resolve the path for that version, and upload only if the file exists. Add `.exe` for win32 when the template has no extension.
4. **No component names in infra-cdk:** Do not reference any specific artifact name or component key (e.g. `thonnas-cli`) in infra-cdk; only use the template and extras from `thonnas-infra.json`.

## Copy to latest (set_latest_link)

When `set_latest_link` is true, the **apply script** (not a Lambda) runs after CDK deploy in a **safe order** (no 404 window):

1. **Copy to latest:** Copy each object from `{prefix}/{version}/...` to `{prefix}/latest/artifact-latest-{platform}-{arch}[.exe]` (overwrite only; `latest/` is never deleted first). The install script uses version `latest` and downloads from `{prefix}/latest/thonnas-cli-latest-{platform}-{arch}[.exe]` with no JSON or version discovery.
2. **Delete old versions:** Delete all keys under `{prefix}/{version}/` for versions other than the current one (cleanup only; user-facing `latest/` is already updated).

No Lambda is deployed or managed; logic lives in `infra-cdk` (`artifact-post-deploy.ts`). If copy fails, nothing is deleted; if delete fails, `latest/` is still correct.

Expected key shape: `{prefix}/{version}/artifact-{version}-{platform}-{arch}` or `...-{platform}-{arch}.exe` (e.g. `beta/0.1.4/thonnas-cli-0.1.4-linux-x64`). Dest key: `{prefix}/latest/artifact-latest-{platform}-{arch}[.exe]`.

## Example (CLI component)

- **Artifacts path:** Single folder `components/cli-node-thonnas-cli/artifacts/` (SEA binaries and source tarball). Plan/apply use only this path; no fallback to repo `dist/` or component `dist/`.
- **Templates:** `{{repo_root}}/components/cli-node-thonnas-cli/artifacts/thonnas-cli-{{version}}-{{platform}}-{{arch}}` and `.../artifacts/thonnas-cli-{{version}}-source.tar.gz`.
- **Version:** From `versionMatch` when set (e.g. `thonnas-package.json` → `version`).
- **Upload:** Only files that exist under that artifacts path (e.g. `thonnas-cli-<version>-linux-x64`, `-darwin-x64`, `-darwin-arm64`, `-win32-x64.exe`, `thonnas-cli-<version>-source.tar.gz`).

## Source tarball (macOS install workaround)

The install script uses **source tarballs on macOS only** (workaround for SEA binary segfault on darwin). It expects a file at the same location as the binaries:

- **URL pattern:** `{prefix}/{version}/thonnas-cli-{version}-source.tar.gz` (e.g. `beta/latest/thonnas-cli-latest-source.tar.gz`).
- **Content:** Pre-built CLI only (no `src/`): one top-level dir `thonnas-cli-{version}-source/` containing `package.json` (`"name": "@thonnas/cli"`), `bin/`, `dist/`, and related metadata. No TypeScript source; the install runs `npm install` and `npm link` only (no build on the target).
- **Produce:** `npm run build:dist` and `npm run build:sea` from the CLI component write to `components/cli-node-thonnas-cli/artifacts/` (gitignored). Infra plan/apply use only this path.

