# Standalone CLI packaging (no Node on host)

**Goal:** Produce a deployable artifact that the shell installer can install on the target system so the host does **not** need npx, Node, or any other runtime. One binary (or self-contained package) per platform that runs standalone.

## Options (summary)

| Approach | Pros | Cons | Cross-platform |
|----------|------|------|----------------|
| **Node.js SEA** (Single Executable Application) | Official (Node 19+), no Node on host, `node --build-sea config.json` in Node 25.5+ | Need to bundle JS first (esbuild/tsc); cross-compile: must set `useCodeCache` and `useSnapshot` to false | Yes (build per platform or use same-node copy + postject) |
| **@yao-pkg/pkg** (fork of Vercel pkg) | Mature, one exe per platform, no Node on host | Original pkg deprecated; community fork | Yes |
| **@better-builds/nodec** | Stays in Node ecosystem, esbuild, simple CLI | Experimental | linux-x64, macos-x64/arm64, win-x64 |
| **Bun `bun build --compile`** | Single command, small binaries | Requires Bun at build time; embeds Bun runtime | Yes |
| **Deno `deno compile`** | Built-in, cross-compile, npm support | Different runtime (Deno) | Yes |

## Recommended: Node.js Single Executable Application (SEA)

**Why:** Stays in Node ecosystem, official support, no Node on host, and the CLI is already Node/TypeScript.

**Flow:**

1. **Bundle** the CLI entry (e.g. `src/bin/thonnas.ts`) to a single CommonJS or ESM file (e.g. esbuild or `tsc` + bundle).
2. **Build SEA** with Node 20.6+ / 25.5+:
   - **Node 25.5+:** `node --build-sea sea-config.json` (no postject needed).
   - **Older:** Generate blob with `node --experimental-sea-config sea-config.json`, then inject with `npx postject <binary> NODE_SEA_BLOB sea-prep.blob ...`.
3. **Cross-compile:** Use a Node binary for the target platform (e.g. download from nodejs.org). In config, set `useCodeCache: false` and `useSnapshot: false` when building for another platform. The SEA config `executable` field can point at a **different** Node binary (e.g. Windows `node.exe` or macOS `node`); the build process injects your blob into that binary without running it, so you can produce Windows/macOS SEA from a Linux host (or container).

**Example sea-config.json (Node 25.5+):**

```json
{
  "main": "dist/bundled-cli.cjs",
  "output": "thonnas-cli",
  "useCodeCache": false,
  "useSnapshot": false
}
```

**Artifact shape for installer:** One standalone executable per platform (e.g. `thonnas-cli-linux-x64`, `thonnas-cli-darwin-arm64`, `thonnas-cli-win-x64.exe`). The install script can download the right one from S3 by OS/arch and place it in `~/.local/bin` or `/usr/local/bin`. No tarball of `node_modules` or dist needed on the host.

## Alternative: @yao-pkg/pkg

If SEA tooling is awkward for the monorepo (e.g. Node version constraints), **@yao-pkg/pkg** is the main maintained fork of Vercel pkg: same workflow (point at entry, get an exe), cross-platform, no Node on host. Install: `npm i -D @yao-pkg/pkg` and run `pkg .` or `pkg package.json` with targets in package.json.

## Docker and CI

**Can SEA be built inside Docker?** Yes.

- **Same platform:** A Linux Docker container can build the **Linux** SEA natively (container Node binary → Linux SEA). No cross-compile needed.
- **Other platforms (cross-compile from Docker):** From a **single Linux container** you can also produce Windows and macOS SEA: download the Node binaries for those platforms from nodejs.org, then run `node --build-sea` with the config `executable` field pointing at each target binary and `output` set to the target filename. The blob (your bundled JS) is platform-agnostic; only the Node binary is platform-specific. The build injects the blob into the target binary without executing it, so you don’t need Wine or a macOS runner—just the binary files.

**CI options:** (1) **Matrix:** one job per OS (ubuntu, macos, windows), each runs `npm run build:sea` on the native runner. (2) **Single Linux job (e.g. Docker):** build Linux SEA natively, then cross-compile Windows and macOS SEA by downloading their Node binaries and running `--build-sea` with `executable` set for each. Option 2 avoids macOS/Windows runners and keeps everything in one Linux environment (Docker or not).

**Different architectures (x64 vs arm64):** Cross-compile works for arch too. The output is the Node binary you inject into; use the Node binary for the target (OS, arch) pair (e.g. `linux-arm64`, `darwin-arm64`, `win-x64`). From one Linux x64 host you can produce linux-x64, linux-arm64, darwin-x64, darwin-arm64, win-x64, etc., by downloading each binary from nodejs.org and running `--build-sea` with `executable` pointing at it. The JS blob is architecture-independent.

**Caveat:** macOS distribution may require code signing/notarization; building the darwin SEA on Linux produces an unsigned binary. Signing can be done later on macOS or via a separate step.

### Can the SEA include extra files (e.g. config-thonnas handlers)?

**Yes, in two ways:**

1. **Assets (data only)**  
   The SEA config supports an optional `"assets"` object (e.g. `"assets": { "handlers.js": "/path/to/handlers.js" }`). At build time Node bundles those files into the binary. At runtime you read them via `require('node:sea').getAsset(key)` or `getAssetAsBlob()` / `getRawAsset()` — they are **data** (ArrayBuffer/string/Blob), not executable modules. So you could ship handler **source** as an asset and then write it to a temp file and load it (complex), or use assets only for non-JS resources.

2. **Loading handlers from disk when running inside a project**  
   Inside an SEA, the embedded script’s `import()` / `require()` only support **built-in** modules (e.g. `node:fs`). Loading a file path like `components/config-thonnas/dist/cli/handlers.js` fails with “No such built-in module: file:///...”.  
   The official approach is to use **`require('node:module').createRequire()`** to create a `require` that can load from disk. The CLI uses this when `require('node:sea').isSea()` is true: it uses `createRequire(componentDir + '/package.json')(handlerPath)` so that `thonnas config resolve` (and other config/db-migrate commands) work when the **project** has `components/config-thonnas` on disk.  
   **Requirement:** The implementation’s handler must be loadable via `require()` (CommonJS or `.cjs`). If the component ships only ESM for the handler, SEA would need a different strategy (e.g. bundle the handler into the CLI at build time).

### Infra and AI providers (no disk load of component code)

- **Infra** (`thonnas infra plan/apply/destroy`): Does **not** dynamically import or require any module from `components/`. It only reads `thonnas-package.json` and `package.json` (via `fs`) and runs **npm scripts** in the provider component directory via `child_process.spawn`. So infra works in SEA as long as the project has the infra provider component on disk and npm available.
- **AI providers** (patch merge, module stripping, wiring extraction): Loaded at runtime from project `.thonnas/libs/{provider}` via `ai-provider-host/runtime-loader.ts` (`createRequire` + `runtime_entry`). The CLI ships only the host contract; provider libs are installed separately (`thonnas init --ai-provider-lib`). In SEA, the same loader applies when libs exist on disk in the project.
- **Config** and **db-migrate**: These **do** load handler modules from `components/<implementation>/dist/...`. The CLI uses `createRequire()` when `sea.isSea()` is true so those handlers load from disk; the implementation must be require-able (CJS).

## What to change in this project

- **Build:** Add a step (e.g. in `scripts/build-dist.js` or a new `scripts/build-standalone.js`) that:
  1. Bundles the CLI to one file (esbuild or similar).
  2. Builds SEA (or pkg) per target platform (linux-x64, darwin-arm64, darwin-x64, win-x64).
- **Artifact naming:** e.g. `thonnas-cli-{version}-{platform}-{arch}` (or `.exe` on Windows) so the install script can pick the right binary.
- **S3 layout:** e.g. `{prefix}/{version}/thonnas-cli-{version}-linux-x64`, plus a "latest" pointer; installer resolves by version (or latest) and platform/arch.
- **Design:** Update FEAT-001 artifact contract to "standalone executable per platform" instead of (or in addition to) a single Node tarball.

## References

- [Node.js Single executable applications (official)](https://nodejs.org/api/single-executable-applications.html)
- [Improving SEA building (Node.js)](https://joyeecheung.github.io/blog/2026/01/26/improving-single-executable-application-building-for-node-js/)
- [@yao-pkg/pkg](https://github.com/yao-pkg/pkg) (pkg fork)
- [@better-builds/nodec](https://www.npmjs.com/package/@better-builds/nodec)
- [Bun executables](https://bun.sh/docs/bundler/executables)
- [Deno compile](https://docs.deno.com/runtime/reference/cli/compile/)

