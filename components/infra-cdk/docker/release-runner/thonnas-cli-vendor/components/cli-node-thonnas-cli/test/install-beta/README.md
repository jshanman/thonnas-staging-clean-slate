# Install script (install-beta) tests

## Docker tests (Linux + Windows-style)

Uses a mock HTTP server and two containers to test `scripts/install-beta.sh`:

- **mock**: Serves `/install-beta`, fake binaries for Linux/Windows/darwin, and `/beta/latest/thonnas-cli-latest-source.tar.gz` (downloaded from website at image build; same path as macOS). Mock build requires network.
- **linux-test**: Uses `node:25-alpine` (Node+npm for source install). Runs `curl mock/install-beta | sh` (installs from source tarball), then `thonnas --version`.
- **windows-test**: Runs the same script with `uname` faked to MINGW64/x86_64 so it downloads the `.exe` artifact, updates `~/.bashrc` with the install bindir, then runs `thonnas --version` after refreshing PATH.

**Run from component root** (`components/cli-node-thonnas-cli`):

```bash
./test/install-beta/run-docker-tests.sh
```

This runs the tests **sequentially** (linux-test, then windows-test) so both finish. Each test prints `LINUX TEST PASSED` or `WINDOWS TEST PASSED` on success and exits 0; on failure prints `... TEST FAILED` and exits 1.

Alternatively, run compose directly (tests run in parallel):

```bash
docker compose -f test/install-beta/docker-compose.yml up --build --abort-on-container-exit
```

**Note:** With `--abort-on-container-exit`, the first container to exit stops the others. The Windows test is much faster than the Linux test (which runs `npm install` on the source tarball). So the Linux container may be killed (exit code 137) before it finishes. Prefer `run-docker-tests.sh` to avoid that.

Mock image build requires network (downloads source tarball from beta CDN).

## Mac-only isolated test

Runs the install flow against a local mock server and verifies **all macOS expectations**:

1. **Node version too low:** Runs the install script with a fake `node` (v18). Asserts exit code 4 and that the script prints instructions to install/update Node.js (v22.22.2+).
2. **Happy path:** With real Node v22+ and npm, sets `THONNAS_INSTALL_LIB` and `npm_config_prefix` to temp dirs (no global pollution). Runs the script, then asserts:
   - Exit 0 and output contains a success message
   - `thonnas` is on PATH and `thonnas --version` works
   - Source was extracted under `THONNAS_INSTALL_LIB`

**Run only on macOS.** Run from component root:

```bash
./test/install-beta/run-mac-isolated.sh
```

Requires: Docker (for the mock server), Node.js v22.22.2+, npm, curl, bash. If Node is missing or &lt; v22, Test 1 still runs; Test 2 is skipped.

