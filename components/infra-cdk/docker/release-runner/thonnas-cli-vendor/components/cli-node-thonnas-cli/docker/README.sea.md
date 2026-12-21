# SEA build with Docker (Node 25+)

Use this when the host Node is &lt; 25.5 and you need the standalone binary (`thonnas-cli-{version}-{platform}-{arch}` or `.exe` on Windows).

## Prerequisites

- [Docker](https://docker.com/get-started/) installed.
- Build context must be the **repo root** (parent of `components/`).

## Commands

From the **repository root**:

```bash
# Pull Node 25 image (optional; build will pull if missing)
docker pull node:25-alpine

# Build the SEA builder image
docker build -f components/cli-node-thonnas-cli/docker/Dockerfile.sea -t thonnas-cli-sea .

# Run SEA build; binaries go to components/cli-node-thonnas-cli/artifacts (same as npm run build:sea / build:dist)
mkdir -p components/cli-node-thonnas-cli/artifacts
# Windows (PowerShell or cmd): mount that folder as /out
# Linux / macOS:
docker run --rm -v "$(pwd)/components/cli-node-thonnas-cli/artifacts:/out" thonnas-cli-sea
```

Output (default CMD): **all five** binaries in the mounted directory (e.g. `components/cli-node-thonnas-cli/artifacts/`):

| File | Platform |
|------|----------|
| `thonnas-cli-{version}-linux-x64` | Linux (e.g. WSL, servers) |
| `thonnas-cli-{version}-linux-arm64` | Linux ARM (glibc; Graviton, Raspberry Pi 64-bit) |
| `thonnas-cli-{version}-win32-x64.exe` | Windows (Git Bash, PowerShell, cmd) |
| `thonnas-cli-{version}-darwin-x64` | macOS Intel |
| `thonnas-cli-{version}-darwin-arm64` | macOS Apple Silicon (M1/M2/M3) |

The container downloads the Windows and macOS Node binaries from nodejs.org and uses Node's SEA `executable` config to inject the same bundle into each (cross-compile). No Node 25 on host required. **Note:** On macOS, the cross-compiled darwin binary can crash at startup (dyld/C++ initializers); if so, build natively with `npm run build:sea` from the CLI component on a Mac with Node 25.5+.

**Single-target builds** (set `THONNAS_SEA_TARGET` and run only one):

- Linux (default): `docker run --rm -v "$(pwd)":/out thonnas-cli-sea sh -c "npm run build:sea"`
- Windows: `THONNAS_SEA_TARGET=win32-x64 npm run build:sea`
- macOS Intel: `THONNAS_SEA_TARGET=darwin-x64 npm run build:sea`
- macOS ARM: `THONNAS_SEA_TARGET=darwin-arm64 npm run build:sea`

## Which binary runs where

| Environment | Use this binary |
|-------------|------------------|
| **WSL** | `thonnas-cli-*-linux-x64` |
| **Git Bash / CMD / PowerShell** (Windows) | `thonnas-cli-*-win32-x64.exe` |
| **macOS Intel** | `thonnas-cli-*-darwin-x64` |
| **macOS Apple Silicon** | `thonnas-cli-*-darwin-arm64` |
| **Linux** | `thonnas-cli-*-linux-x64` |

## Running on macOS (unsigned binary)

SEA binaries built in Docker (or cross-compiled) are **unsigned**. macOS may block or crash them (e.g. "Segmentation fault: 11") due to quarantine or lack of signature.

1. **Use the right binary for your Mac**
   - Apple Silicon (M1/M2/M3): `thonnas-cli-*-darwin-arm64`
   - Intel: `thonnas-cli-*-darwin-x64`  
   Check: `file ./thonnas-cli-*-darwin-*` should match `uname -m` (e.g. `arm64` vs `x86_64`).

2. **Remove quarantine and ad-hoc sign** (run from the directory containing the binary):
   ```bash
   BIN=./thonnas-cli-*-darwin-arm64   # or darwin-x64 on Intel
   xattr -cr "$BIN"
   codesign -s - --force --deep "$BIN"
   "$BIN" --version
   ```
   For distribution you’d use a proper Developer ID and notarization; ad-hoc signing is enough to run locally.

### Still segfaults after signing?

If the crash is in **dyld** during C++ initializers (`__cxx_global_var_init`) before any JS runs, it can be (a) a **cross-compiled** darwin binary from Docker, or (b) a **native** darwin build — in both cases the Node runtime’s C++ startup is failing. For (a), try a native build (step 2). For (b), see step 4.

1. **Confirm architecture** — Wrong-arch binary (e.g. darwin-x64 on Apple Silicon) can segfault:
   ```bash
   uname -m                    # arm64 = Apple Silicon, x86_64 = Intel
   file ./thonnas               # should say arm64 or x86_64 to match
   ```

2. **Try a native build** — Cross-compiled darwin binaries from Docker can be flaky. If you have **Node 25.5+** on your Mac, build the SEA on the host so the binary matches your machine:
   ```bash
   cd components/cli-node-thonnas-cli
   node -v   # must be v25.5.0 or higher
   npm run build:sea
   ```
   Output goes to repo root `dist/thonnas-cli-{version}-darwin-{arm64|x64}`. Run that binary (and ad-hoc sign it if needed). If the native-built binary works, the issue is cross-compilation.

3. **Capture a backtrace** (for reporting or debugging):
   ```bash
   lldb -- ./thonnas --version
   (lldb) run
   (lldb) bt
   (lldb) quit
   ```

4. **Native build still crashes** — If you built on this Mac (even with the [official darwin tar.gz](https://nodejs.org/en/download) via `THONNAS_NODE=...`) and the binary still segfaults in `__cxx_global_var_init` (dyld), this is likely a **Node.js SEA-on-macOS** issue. Please report at [nodejs/node](https://github.com/nodejs/node) with: Node version, macOS version (`sw_vers`), and the lldb `bt` backtrace.    **Workaround:** run the CLI with Node (no standalone exe needed). From anywhere:
   - **Option A (recommended):** `npm link` from the CLI component so `thonnas` is on your PATH:
     ```bash
     cd /path/to/thonnas-cli/components/cli-node-thonnas-cli
     npm run build   # ensure dist is up to date
     npm link
     ```
     Then run `thonnas` from any directory.
   - **Option B:** Add a wrapper to your PATH (e.g. `~/.local/bin/thonnas`) that runs `node /path/to/thonnas-cli/components/cli-node-thonnas-cli/dist/bin/thonnas.js "$@"`.

## Verify Node in the container

```bash
docker run -it --rm --entrypoint sh node:25-alpine
node -v   # e.g. v25.7.0
npm -v    # e.g. 11.10.1
exit
```

