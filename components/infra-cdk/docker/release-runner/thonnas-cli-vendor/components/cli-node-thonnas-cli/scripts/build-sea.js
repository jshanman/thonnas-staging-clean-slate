#!/usr/bin/env node
// @intent Produce Node.js SEA standalone executable for current platform (T-1.9); optional cross-compile via THONNAS_SEA_TARGET (win32-x64, linux-arm64, darwin-x64, darwin-arm64)
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const componentDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(componentDir, '..', '..');

function getVersion() {
  for (const f of ['thonnas-package.json', 'package.json']) {
    const p = path.join(componentDir, f);
    if (fs.existsSync(p)) {
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      const v = data.version || data.thonnas?.version;
      if (v) return v;
    }
  }
  throw new Error('Version not found in thonnas-package.json or package.json');
}

// @intent Download Windows x64 Node binary for SEA cross-compile; requires curl and unzip (e.g. in Alpine)
function ensureWindowsNodeExe(componentDir, nodeVersionStr) {
  const extractDir = path.join(componentDir, 'dist', 'node-win-x64');
  const dirName = `node-v${nodeVersionStr}-win-x64`;
  const nodeExe = path.join(extractDir, dirName, 'node.exe');
  if (fs.existsSync(nodeExe)) return nodeExe;

  const url = `https://nodejs.org/dist/v${nodeVersionStr}/node-v${nodeVersionStr}-win-x64.zip`;
  const zipPath = path.join(componentDir, 'dist', 'node-win-x64.zip');
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });

  console.log('[build-sea] Downloading Windows Node v' + nodeVersionStr + ' for cross-compile...');
  try {
    execSync(`curl -fsSL "${url}" -o "${zipPath}"`, { cwd: componentDir, stdio: 'inherit' });
    fs.mkdirSync(extractDir, { recursive: true });
    execSync(`unzip -o "${zipPath}" -d "${extractDir}"`, { cwd: componentDir, stdio: 'inherit' });
  } catch (e) {
    console.error('[build-sea] Download/unzip failed. Use Docker (has curl+unzip) or set THONNAS_NODE_WIN_EXE to path to node.exe.');
    throw e;
  }
  if (!fs.existsSync(nodeExe)) throw new Error('node.exe not found at ' + nodeExe);
  return nodeExe;
}

// @intent Download macOS (darwin) Node binary for SEA cross-compile; requires curl and tar (e.g. in Alpine)
function ensureDarwinNode(componentDir, nodeVersionStr, darwinArch) {
  const extractDir = path.join(componentDir, 'dist', `node-darwin-${darwinArch}`);
  const dirName = `node-v${nodeVersionStr}-darwin-${darwinArch}`;
  const nodeBin = path.join(extractDir, dirName, 'bin', 'node');
  if (fs.existsSync(nodeBin)) return nodeBin;

  const url = `https://nodejs.org/dist/v${nodeVersionStr}/node-v${nodeVersionStr}-darwin-${darwinArch}.tar.gz`;
  const tarPath = path.join(componentDir, 'dist', `node-darwin-${darwinArch}.tar.gz`);
  fs.mkdirSync(path.dirname(tarPath), { recursive: true });

  console.log('[build-sea] Downloading macOS ' + darwinArch + ' Node v' + nodeVersionStr + ' for cross-compile...');
  try {
    execSync(`curl -fsSL "${url}" -o "${tarPath}"`, { cwd: componentDir, stdio: 'inherit' });
    fs.mkdirSync(extractDir, { recursive: true });
    execSync(`tar -xzf "${tarPath}" -C "${extractDir}"`, { cwd: componentDir, stdio: 'inherit' });
  } catch (e) {
    console.error('[build-sea] Download/tar failed for darwin-' + darwinArch + '. Use Docker (has curl+tar).');
    throw e;
  }
  if (!fs.existsSync(nodeBin)) throw new Error('node binary not found at ' + nodeBin);
  return nodeBin;
}

// @intent Download a Linux Node binary (glibc build from nodejs.org) for SEA cross-compile, e.g. linux-arm64 from an x64 builder
function ensureLinuxNode(componentDir, nodeVersionStr, linuxArch) {
  const extractDir = path.join(componentDir, 'dist', `node-linux-${linuxArch}`);
  const dirName = `node-v${nodeVersionStr}-linux-${linuxArch}`;
  const nodeBin = path.join(extractDir, dirName, 'bin', 'node');
  if (fs.existsSync(nodeBin)) return nodeBin;

  const url = `https://nodejs.org/dist/v${nodeVersionStr}/${dirName}.tar.gz`;
  const tarPath = path.join(componentDir, 'dist', `node-linux-${linuxArch}.tar.gz`);
  fs.mkdirSync(path.dirname(tarPath), { recursive: true });

  console.log('[build-sea] Downloading Linux ' + linuxArch + ' Node v' + nodeVersionStr + ' for cross-compile...');
  try {
    execSync(`curl -fsSL "${url}" -o "${tarPath}"`, { cwd: componentDir, stdio: 'inherit' });
    fs.mkdirSync(extractDir, { recursive: true });
    execSync(`tar -xzf "${tarPath}" -C "${extractDir}"`, { cwd: componentDir, stdio: 'inherit' });
  } catch (e) {
    console.error('[build-sea] Download/tar failed for linux-' + linuxArch + '. Use Docker (has curl+tar).');
    throw e;
  }
  if (!fs.existsSync(nodeBin)) throw new Error('node binary not found at ' + nodeBin);
  return nodeBin;
}

const CROSS_TARGETS = {
  'linux-arm64': { getNode: (c, v) => ensureLinuxNode(c, v, 'arm64'), outName: (ver) => `thonnas-cli-${ver}-linux-arm64` },
  'win32-x64': { getNode: (c, v) => ensureWindowsNodeExe(c, v), outName: (ver) => `thonnas-cli-${ver}-win32-x64.exe` },
  'win32': { getNode: (c, v) => ensureWindowsNodeExe(c, v), outName: (ver) => `thonnas-cli-${ver}-win32-x64.exe` },
  'darwin-x64': { getNode: (c, v) => ensureDarwinNode(c, v, 'x64'), outName: (ver) => `thonnas-cli-${ver}-darwin-x64` },
  'darwin-arm64': { getNode: (c, v) => ensureDarwinNode(c, v, 'arm64'), outName: (ver) => `thonnas-cli-${ver}-darwin-arm64` },
};

function main() {
  const targetEnv = process.env.THONNAS_SEA_TARGET;
  const crossTarget = CROSS_TARGETS[targetEnv];
  const platform = crossTarget ? (targetEnv.startsWith('win') ? 'win32' : targetEnv.startsWith('linux') ? 'linux' : 'darwin') : process.platform;
  const arch = crossTarget ? (targetEnv.includes('arm64') ? 'arm64' : 'x64') : process.arch;
  const version = getVersion();
  const ext = platform === 'win32' ? '.exe' : '';
  const outName = `thonnas-cli-${version}-${platform}-${arch}${ext}`;
  const outDir = process.env.THONNAS_SEA_OUTPUT || path.join(componentDir, 'artifacts');
  const outputPath = path.join(outDir, outName);

  const nodeVersionStr = process.version.slice(1);
  const nodeVersion = nodeVersionStr.split('.').map(Number);
  const hasBuildSea = nodeVersion[0] > 25 || (nodeVersion[0] === 25 && nodeVersion[1] >= 5);
  if (!hasBuildSea) {
    console.error('[build-sea] Node 25.5+ required for node --build-sea. Current:', process.version);
    process.exit(1);
  }

  // 1. Ensure dist exists (tsc). THONNAS_ENV (e.g. production) sets default registry_url in built CLI
  execSync('npm run build', { cwd: componentDir, stdio: 'inherit' });

  // 2. Bundle to single file (esbuild) — platform-agnostic; inject version for SEA --version
  const esbuild = require('esbuild');
  const bundlePath = path.join('dist', 'bundled-cli.cjs');
  const entryPath = path.join(componentDir, 'dist', 'bin', 'thonnas.js');
  const injectedVersion = getVersion();
  esbuild.buildSync({
    entryPoints: [entryPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    // @intent Prefer ESM dependency entries so SEA bundles packages like jsonc-parser without UMD runtime require().
    mainFields: ['module', 'main'],
    outfile: path.join(componentDir, bundlePath),
    // a native addon cannot be bundled: it stays external and is loaded lazily by the two journeys commands that need it
    external: ['@ast-grep/napi'],
    define: { __THONNAS_CLI_VERSION__: JSON.stringify(injectedVersion) },
  });

  const runSeaBuild = (seaConfig) => {
    const seaConfigPath = path.join(componentDir, 'dist', 'sea-config.json');
    fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2));
    const nodeExe = process.env.THONNAS_NODE || 'node';
    execSync(`"${nodeExe}" --build-sea "${seaConfigPath}"`, { cwd: componentDir, stdio: 'inherit' });
  };

  const schemasDir = path.join(componentDir, 'dist', 'config', 'schemas');
  const schemaAssets = {};
  const schemaFiles = [
    'thonnas-config.schema.json',
    'thonnas-secrets.schema.json',
    'thonnas-infra.schema.json',
    'thonnas-package.schema.json',
    'thonnas-db.schema.json',
    'thonnas-ai.schema.json',
    'thonnas-events.schema.json',
    'event-catalog-ids.json',
  ];
  for (const name of schemaFiles) {
    const fullPath = path.join(schemasDir, name);
    if (fs.existsSync(fullPath)) {
      schemaAssets[name] = fullPath;
    }
  }

  // @intent Bundle init templates so "thonnas init" works in SEA (template-loader uses sea.getAsset)
  const templatesDir = path.join(componentDir, 'templates');
  const templateFiles = ['default.json', 'minimal.json', 'fullstack.json', 'fullstack-web.json', 'api-only.json'];
  for (const name of templateFiles) {
    const fullPath = path.join(templatesDir, name);
    if (fs.existsSync(fullPath)) {
      schemaAssets[name] = fullPath;
    }
  }

  // @intent Embed the native ast-grep addon (journeys impact/coverage) for the host platform; loaded at runtime via process.dlopen
  // (see src/lib/journeys/ast-impact-index.ts). Cross-compiled targets need their platform package installed alongside.
  // @intent npm only installs the optional platform package matching the BUILD host, so cross-targets (win32/darwin built in Docker/linux) fetch theirs with `npm pack`.
  const napiVersion = require(path.join(componentDir, 'node_modules', '@ast-grep', 'napi', 'package.json')).version;
  const isMusl = platform === 'linux' && !crossTarget && (() => { try { return /musl/.test(fs.readFileSync('/usr/bin/ldd', 'utf8')); } catch { return false; } })();
  const napiPkgDir = platform === 'win32' ? 'win32-x64-msvc' : platform === 'linux' ? `linux-${arch}-${isMusl ? 'musl' : 'gnu'}` : `${platform}-${arch}`;
  const findNode = (dir) => fs.existsSync(dir) && (fs.readdirSync(dir).find((n) => n.endsWith('.node')) || '');
  let napiDir = path.join(componentDir, 'node_modules', '@ast-grep', `napi-${napiPkgDir}`);
  let napiFile = findNode(napiDir);
  if (!napiFile) {
    const packDir = path.join(componentDir, 'dist', 'napi-' + napiPkgDir);
    fs.mkdirSync(packDir, { recursive: true });
    try {
      const tgz = execSync(`npm pack @ast-grep/napi-${napiPkgDir}@${napiVersion} --silent`, { cwd: packDir, encoding: 'utf8' }).trim().split('\n').pop();
      execSync(`tar -xzf "${tgz}" --strip-components=1`, { cwd: packDir, stdio: 'inherit' });
    } catch (e) {
      console.error('[build-sea] Could not fetch @ast-grep/napi-' + napiPkgDir + ': ' + e.message);
    }
    napiDir = packDir;
    napiFile = findNode(packDir);
  }
  if (napiFile) {
    schemaAssets['ast-grep-napi.node'] = path.join(napiDir, napiFile);
  } else if (process.env.THONNAS_SEA_ALLOW_NO_NATIVE === '1') {
    console.warn('[build-sea] WARNING: @ast-grep/napi-' + napiPkgDir + ' not found; journeys impact/coverage will be unavailable in this binary.');
  } else {
    console.error('[build-sea] @ast-grep/napi-' + napiPkgDir + ' addon not found; refusing to build a binary without journeys impact/coverage. Set THONNAS_SEA_ALLOW_NO_NATIVE=1 to override.');
    process.exit(1);
  }

  const baseSeaConfig = {
    main: path.resolve(componentDir, path.join('dist', 'bundled-cli.cjs')),
    useCodeCache: false,
    useSnapshot: false,
    // @intent Suppress SEA experimental and require-shim warnings for end users
    disableExperimentalSEAWarning: true,
    execArgv: ['--no-warnings'],
    assets: schemaAssets,
  };

  if (crossTarget) {
    let nodeBinary;
    try {
      nodeBinary = crossTarget.getNode(componentDir, nodeVersionStr);
    } catch (err) {
      console.error('[build-sea] Cross-compile failed for ' + targetEnv + ':', err.message);
      process.exit(1);
    }
    const outFileName = crossTarget.outName(version);
    const crossOutPath = path.resolve(outDir, outFileName);
    runSeaBuild({
      ...baseSeaConfig,
      executable: nodeBinary,
      output: crossOutPath,
    });
    console.log('Created', crossOutPath);
  } else {
    baseSeaConfig.output = path.resolve(outDir, outName);
    if (process.env.THONNAS_NODE) {
      baseSeaConfig.executable = process.env.THONNAS_NODE;
    }
    runSeaBuild(baseSeaConfig);
    console.log('Created', outputPath);
  }
}

main();

