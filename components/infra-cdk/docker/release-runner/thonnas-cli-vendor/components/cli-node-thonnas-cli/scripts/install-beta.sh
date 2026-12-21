#!/usr/bin/env bash
# Install Thonnas CLI (beta). Must be run with bash (not sh).
# Piped install (stdin is this script, not the API):
#   curl -fsSL https://thonnas.parfiamlabs.com/install-beta?agree-to-terms=yes | bash
#   (or legacy host that serves this file; API for signed URLs is INSTALL_API_BASE below)
# Exit codes: 0 success; 1 usage/config; 2 network; 3 download/HTTP; 4 extract/install; 5 unsupported platform
# Defaults: THONNAS_INSTALL_VERSION=latest, INSTALL_API_BASE=install-beta HTTPS host (CloudFront + Lambda URL API)
# Overrides: THONNAS_INSTALL_ARTIFACT_URL, THONNAS_INSTALL_VERSION, THONNAS_INSTALL_BASE_URL, INSTALL_API_BASE,
#            INSTALL_PREFIX, THONNAS_INSTALL_LIB (Linux/macOS: where to extract source, default ~/.local/share/thonnas-cli)
# Linux/macOS: require Node.js v22.22.2+ and npm; download source tarball, extract to THONNAS_INSTALL_LIB, npm install + npm link, verify.
# Windows: download SEA binary and copy to INSTALL_PREFIX/bin (or ~/.local/bin).
set -e

# Colors for success output (only when stderr is a TTY)
if [ -t 2 ]; then
  GREEN=$'\033[32m'
  BOLD=$'\033[1m'
  RESET=$'\033[0m'
else
  GREEN=''; BOLD=''; RESET=''
fi

MIN_NODE_MAJOR=22
MIN_NODE_VERSION=22.22.2

# Defaults for curl | sh (overridable by env)
# INSTALL_API_BASE: signed-URL API base (e.g. https://install-beta.thonnas-mvp.parfiamlabs.com)
INSTALL_API_BASE="${INSTALL_API_BASE:-https://install-beta.thonnas-mvp.parfiamlabs.com}"
THONNAS_INSTALL_BASE_URL="${THONNAS_INSTALL_BASE_URL:-http://sea.thonnas.parfiamlabs.com/beta}"
THONNAS_INSTALL_VERSION="${THONNAS_INSTALL_VERSION:-latest}"

# --- Exit code constants (for scriptability and CI)
EXIT_SUCCESS=0
EXIT_USAGE=1
EXIT_NETWORK=2
EXIT_HTTP=3
EXIT_INSTALL=4
EXIT_PLATFORM=5

# --- Detect platform/arch for SEA artifact selection (linux-x64, darwin-arm64, darwin-x64, win32-x64)
detect_platform_arch() {
  local os
  local arch
  case "$(uname -s)" in
    Linux)  os="linux" ;;
    Darwin) os="darwin" ;;
    MINGW*|MSYS*|CYGWIN*) os="win32" ;;
    *) echo "Unsupported OS: $(uname -s)" >&2; exit "$EXIT_PLATFORM" ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) arch="x64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) echo "Unsupported arch: $(uname -m)" >&2; exit "$EXIT_PLATFORM" ;;
  esac
  echo "${os}-${arch}"
}

# --- Resolve version: from env, or "latest" (download from {base}/latest/thonnas-cli-latest-{platform}-{arch}; no JSON)
resolve_version() {
  if [ -n "${THONNAS_INSTALL_VERSION:-}" ]; then
    echo "$THONNAS_INSTALL_VERSION"
    return
  fi
  echo "latest"
}

# --- Build artifact URL for SEA binary: {base}/{version}/thonnas-cli-{version}-{platform}-{arch}[.exe]
build_artifact_url() {
  local base="$1"
  local version="$2"
  local platform_arch="$3"
  local os="${platform_arch%-*}"
  local ext=""
  [ "$os" = "win32" ] && ext=".exe"
  echo "${base%/}/${version}/thonnas-cli-${version}-${platform_arch}${ext}"
}

# --- Build artifact URL for source tarball (same location as binaries): {base}/{version}/thonnas-cli-{version}-source.tar.gz
build_source_artifact_url() {
  local base="$1"
  local version="$2"
  echo "${base%/}/${version}/thonnas-cli-${version}-source.tar.gz"
}

# --- Fetch signed S3 URL from install API (Lambda behind CloudFront)
# Path and query params must match api-lambda-s3-signed-url handler: /install-beta/signed-url?agree-to-terms=yes&platform=&version=
# Returns the presigned S3 GET URL on stdout; exits on failure.
fetch_signed_url() {
  local api_base="$1"
  local platform="$2"
  local version="$3"
  local endpoint="${api_base%/}/install-beta/signed-url"
  local json
  # -G + --data-urlencode: safe for odd version strings; -f fails on 4xx/5xx so we do not treat error JSON as a URL
  json=$(curl -sSfL -G "$endpoint" \
    --data-urlencode "agree-to-terms=yes" \
    --data-urlencode "platform=${platform}" \
    --data-urlencode "version=${version}") || {
    echo "Failed to fetch signed URL from ${endpoint} (network or HTTP error)." >&2
    exit "$EXIT_NETWORK"
  }
  local download_url=""
  if command -v jq >/dev/null 2>&1; then
    download_url=$(echo "$json" | jq -r '.url // empty')
    if [ -z "$download_url" ] || [ "$download_url" = "null" ]; then
      local err
      err=$(echo "$json" | jq -r '.error // empty')
      [ -n "$err" ] && echo "Install API error: $err" >&2
    fi
  else
    download_url=$(echo "$json" | sed -n 's/.*"url"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
    if [ -z "$download_url" ]; then
      err=$(echo "$json" | sed -n 's/.*"error"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
      [ -n "$err" ] && echo "Install API error: $err" >&2
    fi
  fi
  if [ -z "$download_url" ]; then
    echo "Invalid response from install API (expected JSON with \"url\")." >&2
    exit "$EXIT_HTTP"
  fi
  echo "$download_url"
}

# --- Download to temp file; exit on HTTP error
download_artifact() {
  local url="$1"
  local out="$2"
  local code_file="${out}.http_code"
  local code
  echo "Downloading..." >&2
  curl -sSfL -w '%{http_code}' -o "$out" "$url" > "$code_file"
  code=$(cat "$code_file" 2>/dev/null || echo "000")
  rm -f "$code_file"
  if [ "$code" != "200" ]; then
    echo "HTTP $code downloading $url" >&2
    exit "$EXIT_HTTP"
  fi
}

# --- Return 0 when dir is already on PATH
path_has_dir() {
  local dir="$1"
  local entry
  IFS=':'
  for entry in $PATH; do
    [ "$entry" = "$dir" ] && return 0
  done
  return 1
}

# --- Resolve install bindir (INSTALL_PREFIX/bin or ~/.local/bin)
get_install_bindir() {
  if [ -n "${INSTALL_PREFIX:-}" ]; then
    echo "${INSTALL_PREFIX%/}/bin"
  else
    echo "${HOME}/.local/bin"
  fi
}

# --- Resolve shell profile for PATH persistence (zsh on macOS, bash elsewhere)
get_shell_profile() {
  case "$(basename "${SHELL:-}")" in
    zsh) echo "${HOME}/.zshrc" ;;
    bash)
      if [ "$(uname -s)" = "Darwin" ] && [ -f "${HOME}/.bash_profile" ]; then
        echo "${HOME}/.bash_profile"
      else
        echo "${HOME}/.bashrc"
      fi
      ;;
    *)
      if [ -f "${HOME}/.profile" ]; then
        echo "${HOME}/.profile"
      else
        echo "${HOME}/.bashrc"
      fi
      ;;
  esac
}

# --- Persist bindir in shell profile for Git Bash / Unix shells
ensure_shell_profile_path_export() {
  local bindir="$1"
  local profile_file="${2:-$(get_shell_profile)}"
  local marker="# thonnas-cli install"
  local line="export PATH=\"${bindir}:\$PATH\" ${marker}"

  if [ -f "$profile_file" ] && grep -qF "$bindir" "$profile_file" 2>/dev/null; then
    return 1
  fi
  mkdir -p "$(dirname "$profile_file")"
  {
    echo ""
    echo "$line"
  } >> "$profile_file"
  return 0
}

# --- Persist bindir in ~/.bashrc (Windows Git Bash)
ensure_bashrc_path_export() {
  ensure_shell_profile_path_export "$1" "${HOME}/.bashrc"
}

# --- Add bindir to Windows user PATH (PowerShell/CMD) when Git for Windows provides cygpath
ensure_windows_user_path() {
  local bindir="$1"
  local win_dir=""

  if ! command -v powershell.exe >/dev/null 2>&1; then
    return 1
  fi
  if command -v cygpath >/dev/null 2>&1; then
    win_dir=$(cygpath -w "$bindir")
  else
    return 1
  fi

  powershell.exe -NoProfile -Command "
    \$bindir = '$win_dir';
    \$userPath = [Environment]::GetEnvironmentVariable('Path', 'User');
    if (\$null -eq \$userPath) { \$userPath = '' }
    if (\$userPath -notlike \"*\$bindir*\") {
      [Environment]::SetEnvironmentVariable('Path', \$bindir + ';' + \$userPath, 'User');
      exit 0
    }
    exit 1
  " >/dev/null 2>&1
}

# --- Print commands to refresh PATH in the current terminal session
print_path_refresh_instructions() {
  local bindir="$1"
  local profile_updated="$2"
  local profile_file="${3:-${HOME}/.bashrc}"
  local profile_name="${profile_file##*/}"

  echo ""
  echo "Run this command to use thonnas in your current terminal session:"
  echo "  export PATH=\"$bindir:\$PATH\""
  echo ""
  if [ "$profile_updated" = "1" ]; then
    echo "Added $bindir to ~/${profile_name} for future sessions."
    echo "Or reload your profile now:"
    echo "  source ~/${profile_name}"
  elif [ -f "$profile_file" ] && grep -qF "$bindir" "$profile_file" 2>/dev/null; then
    echo "$bindir is already in ~/${profile_name}."
    echo "Reload your profile:"
    echo "  source ~/${profile_name}"
  else
    echo "Persist for future sessions:"
    echo "  echo 'export PATH=\"$bindir:\$PATH\"  # thonnas-cli' >> ~/${profile_name}"
    echo "  source ~/${profile_name}"
  fi
}

# --- Windows: configure PATH, verify thonnas, print session refresh commands
finish_windows_install() {
  local bindir="$1"
  local bashrc_updated=0
  local win_path_updated=0
  local thonnas_cmd=""

  if ensure_bashrc_path_export "$bindir"; then
    bashrc_updated=1
  fi
  if ensure_windows_user_path "$bindir"; then
    win_path_updated=1
  fi

  export PATH="$bindir:$PATH"

  if command -v thonnas >/dev/null 2>&1; then
    thonnas_cmd="thonnas"
  elif command -v thonnas.exe >/dev/null 2>&1; then
    thonnas_cmd="thonnas.exe"
  fi

  if [ -n "$thonnas_cmd" ] && $thonnas_cmd --version >/dev/null 2>&1; then
    echo "${GREEN}✓ Thonnas CLI installed successfully.${RESET}"
    echo "  $($thonnas_cmd --version 2>/dev/null || true)"
    echo "  ${BOLD}Run \`thonnas\` from any directory.${RESET}"
  else
    echo "Installed $bindir/thonnas.exe, but \`thonnas\` is not on PATH in this shell yet." >&2
  fi

  print_path_refresh_instructions "$bindir" "$bashrc_updated" "${HOME}/.bashrc"

  if [ "$win_path_updated" = "1" ]; then
    echo ""
    echo "Also added $bindir to your Windows user PATH (new PowerShell/CMD windows)."
  fi
}

# --- Linux/macOS: configure PATH, verify thonnas, print session refresh commands
finish_unix_install() {
  local npm_bin="$1"
  local profile_file
  local profile_updated=0

  [ -n "$npm_bin" ] || {
    echo "Installed, but could not determine npm global bin directory for PATH setup." >&2
    echo "Run: npm bin -g" >&2
    echo "Then add that directory to your PATH and run: thonnas --version" >&2
    return 0
  }

  profile_file=$(get_shell_profile)
  if ensure_shell_profile_path_export "$npm_bin" "$profile_file"; then
    profile_updated=1
  fi

  export PATH="${npm_bin}:$PATH"

  if command -v thonnas >/dev/null 2>&1 && thonnas --version >/dev/null 2>&1; then
    echo "${GREEN}✓ Thonnas CLI installed successfully.${RESET}"
    echo "  $(thonnas --version 2>/dev/null || true)"
    echo "  ${BOLD}Run \`thonnas\` from any directory.${RESET}"
  else
    echo "Installed, but \`thonnas\` is not on PATH in this shell yet." >&2
  fi

  print_path_refresh_instructions "$npm_bin" "$profile_updated" "$profile_file"
}

# --- Install: SEA binary -> INSTALL_PREFIX/bin (or ~/.local/bin); tarball -> extract then copy bin
install_artifact() {
  local file="$1"
  local platform_arch="$2"
  local os="${platform_arch%-*}"
  local bindir="${INSTALL_PREFIX:-/usr/local}/bin"
  if [ -z "${INSTALL_PREFIX:-}" ]; then
    bindir="${HOME}/.local/bin"
    mkdir -p "$bindir"
  else
    mkdir -p "$bindir"
  fi

  if [ "$os" = "win32" ]; then
    [ -f "$file" ] || (echo "Artifact not found: $file" >&2; exit "$EXIT_INSTALL")
    chmod +x "$file"
    cp "$file" "$bindir/thonnas.exe" || (echo "Copy failed" >&2; exit "$EXIT_INSTALL")
    echo "Installed $bindir/thonnas.exe"
  else
    if echo "$file" | grep -q '\.tar\.gz$'; then
      local tmpdir
      tmpdir=$(mktemp -d)
      tar -xzf "$file" -C "$tmpdir" || (echo "Extract failed" >&2; rm -rf "$tmpdir"; exit "$EXIT_INSTALL")
      if [ -f "$tmpdir/bin/thonnas" ]; then
        cp "$tmpdir/bin/thonnas" "$bindir/thonnas" && chmod +x "$bindir/thonnas"
      elif [ -f "$tmpdir/thonnas" ]; then
        cp "$tmpdir/thonnas" "$bindir/thonnas" && chmod +x "$bindir/thonnas"
      else
        find "$tmpdir" -name thonnas -type f -exec cp {} "$bindir/thonnas" \; -exec chmod +x "$bindir/thonnas" \;
        [ -x "$bindir/thonnas" ] || (echo "No thonnas binary in tarball" >&2; rm -rf "$tmpdir"; exit "$EXIT_INSTALL")
      fi
      rm -rf "$tmpdir"
      echo "Installed from tarball into $bindir"
    else
      [ -f "$file" ] || (echo "Artifact not found: $file" >&2; exit "$EXIT_INSTALL")
      chmod +x "$file"
      cp "$file" "$bindir/thonnas" || (echo "Copy failed" >&2; exit "$EXIT_INSTALL")
      echo "Installed $bindir/thonnas"
    fi
  fi
}

# --- Check Node.js version (e.g. v22.22.2); return 0 if >= MIN_NODE_VERSION (major.minor.patch compare)
check_node_version() {
  local v
  v=$(node -v 2>/dev/null | sed -n 's/^v\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\).*/\1/p')
  [ -n "$v" ] || return 1
  [ "$(printf '%s\n%s\n' "$MIN_NODE_VERSION" "$v" | sort -t. -k1,1n -k2,2n -k3,3n | head -n1)" = "$MIN_NODE_VERSION" ]
}

# --- Linux/macOS: print instructions to install/update Node.js and exit
print_node_instructions() {
  echo "Thonnas CLI requires Node.js v${MIN_NODE_VERSION} or later and npm." >&2
  echo "" >&2
  echo "Install or update Node.js:" >&2
  echo "  • Recommended: https://nodejs.org (download the LTS version)" >&2
  echo "  • Or with Homebrew: brew install node" >&2
  echo "  • Or with nvm: nvm install 22 && nvm use 22  # needs 22.22.2 or later" >&2
  echo "  • Or with fnm: fnm install --lts" >&2
  echo "" >&2
  echo "Then run this install script again." >&2
}

# --- Linux/macOS: install from source tarball into a permanent lib dir, npm link, and verify
# Uses THONNAS_INSTALL_LIB (default ~/.local/share/thonnas-cli) so the linked package persists.
install_macos() {
  local tarball_file="$1"
  local base="${2:-}"
  local version="${3:-latest}"
  [ -f "$tarball_file" ] || (echo "Source tarball not found: $tarball_file" >&2; exit "$EXIT_INSTALL")

  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    echo "Node.js and npm are required for installation (Linux/macOS)." >&2
    print_node_instructions
    exit "$EXIT_INSTALL"
  fi
  if ! check_node_version; then
    echo "Node.js $(node -v 2>/dev/null || echo 'not found') is below the minimum required (v${MIN_NODE_VERSION}+)." >&2
    print_node_instructions
    exit "$EXIT_INSTALL"
  fi

  local lib_dir="${THONNAS_INSTALL_LIB:-$HOME/.local/share/thonnas-cli}"
  mkdir -p "$lib_dir"
  local extract_dir
  extract_dir=$(mktemp -d)
  if ! tar -xzf "$tarball_file" -C "$extract_dir"; then
    echo "Extract failed" >&2
    rm -rf "$extract_dir"
    exit "$EXIT_INSTALL"
  fi
  local root="$extract_dir"
  local count
  count=$(ls -A "$root" 2>/dev/null | wc -l)
  if [ "$count" -eq 1 ]; then
    root="$extract_dir/$(ls -A "$extract_dir" | head -1)"
  fi
  local cli_dir=""
  if [ -f "$root/components/cli-node-thonnas-cli/package.json" ]; then
    cli_dir="$root/components/cli-node-thonnas-cli"
  elif [ -f "$root/package.json" ] && grep -q '"name"[[:space:]]*:[[:space:]]*"@thonnas/cli"' "$root/package.json" 2>/dev/null; then
    cli_dir="$root"
  else
    echo "Source tarball must contain components/cli-node-thonnas-cli or @thonnas/cli package.json at top level." >&2
    rm -rf "$extract_dir"
    exit "$EXIT_INSTALL"
  fi

  local version_dir
  version_dir=$(basename "$root")
  local dest_dir="$lib_dir/$version_dir"
  rm -rf "$dest_dir"
  if ! cp -R "$root" "$dest_dir"; then
    echo "Failed to copy to $dest_dir" >&2
    rm -rf "$extract_dir"
    exit "$EXIT_INSTALL"
  fi
  rm -rf "$extract_dir"

  local linked_cli_dir=""
  if [ -f "$dest_dir/components/cli-node-thonnas-cli/package.json" ]; then
    linked_cli_dir="$dest_dir/components/cli-node-thonnas-cli"
  else
    linked_cli_dir="$dest_dir"
  fi
  if ! (cd "$linked_cli_dir" && npm install --no-fund --no-audit 2>/dev/null && npm link); then
    echo "npm install or npm link failed" >&2
    exit "$EXIT_INSTALL"
  fi

  local npm_bin
  npm_bin=$(npm bin -g 2>/dev/null || true)
  if [ -z "$npm_bin" ] || [ ! -d "$npm_bin" ]; then
    local npm_prefix
    npm_prefix=$(npm config get prefix 2>/dev/null || true)
    if [ -n "$npm_prefix" ] && [ -d "$npm_prefix/bin" ]; then
      npm_bin="$npm_prefix/bin"
    else
      npm_bin=""
    fi
  fi

  finish_unix_install "$npm_bin"
}

# --- Main
main() {
  local download_url=""
  local base=""
  local version
  version=$(resolve_version)
  local platform_arch
  platform_arch=$(detect_platform_arch)
  local os="${platform_arch%-*}"

  # Override: full URL (direct download)
  if [ -n "${THONNAS_INSTALL_ARTIFACT_URL:-}" ]; then
    download_url="$THONNAS_INSTALL_ARTIFACT_URL"
    base="${THONNAS_INSTALL_BASE_URL:-}"
  else
    # Use signed-URL API (default when INSTALL_API_BASE is set)
    local api_base="${INSTALL_API_BASE:-https://install-beta.thonnas-mvp.parfiamlabs.com}"
    local platform_param
    if [ "$os" = "win32" ]; then
      platform_param="$platform_arch"
    else
      platform_param="source"
    fi
    download_url=$(fetch_signed_url "$api_base" "$platform_param" "$version")
    base="${THONNAS_INSTALL_BASE_URL:-}"
  fi

  local tmpdir
  tmpdir=$(mktemp -d)
  trap "rm -rf $tmpdir" EXIT
  local outfile="$tmpdir/artifact"
  if ! download_artifact "$download_url" "$outfile"; then
    exit "$EXIT_HTTP"
  fi

  echo "Installing..." >&2
  if [ "$os" = "win32" ]; then
    install_artifact "$outfile" "$platform_arch"
    finish_windows_install "$(get_install_bindir)"
  else
    ( install_macos "$outfile" "$base" "$version" ) || true
  fi
  exit $?
}

main "$@"

