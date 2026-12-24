/**
 * Verdaccio Helper - Utilities for connecting to Verdaccio in tests
 * 
 * This helper expects the custom Thonnas Verdaccio server to be running externally.
 */

import { ChildProcess, exec } from 'child_process';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import axios from 'axios';
import * as tar from 'tar';
import { promisify } from 'util';

const execAsync = promisify(exec);

export interface VerdaccioInstance {
  process: ChildProcess | null;
  registryUrl: string;
  stop: () => void;
}

export interface PackageInfo {
  name: string;
  version: string;
  description?: string;
  thonnas?: any;
  dependencies?: Record<string, string>;
}

/**
 * Start a Verdaccio instance for testing
 * 
 * NOTE: This expects the custom Thonnas Verdaccio server to be running.
 * Start it with: docker-compose up -d in thonnas-dependency-manager-verdaccio-server
 * 
 * @param port Port to listen on
 * @returns Verdaccio instance
 */
export async function startVerdaccio(port: number = 4873): Promise<VerdaccioInstance> {
  const registryUrl = `http://localhost:${port}`;

  // Check if Verdaccio is already running
  try {
    await axios.get(registryUrl, { timeout: 2000 });
    console.log(`✓ Using existing Verdaccio instance at ${registryUrl}`);
  } catch (error) {
    throw new Error(
      `Verdaccio is not running at ${registryUrl}\n\n` +
      `Please start the custom Thonnas Verdaccio server:\n` +
      `  cd C:\\code\\thonnas-dependency-manager-verdaccio-server\n` +
      `  $env:VERDACCIO_PORT=${port}\n` +
      `  docker-compose up -d\n\n` +
      `Or run: docker run -d -p ${port}:${port} thonnas-verdaccio:latest`
    );
  }

  // Wait for server to be fully ready
  await waitForServer(registryUrl, 5000);

  const instance: VerdaccioInstance = {
    process: null as any, // Not managing process, using external instance
    registryUrl,
    stop: () => {
      // Don't stop external Verdaccio - it's managed separately
      console.log('✓ Verdaccio instance remains running (managed externally)');
    },
  };

  return instance;
}

/**
 * Wait for server to be ready
 * @param url Server URL
 * @param timeout Timeout in milliseconds
 */
export async function waitForServer(url: string, timeout: number = 10000): Promise<void> {
  const startTime = Date.now();

  while (Date.now() - startTime < timeout) {
    try {
      await axios.get(url, { timeout: 1000 });
      // Server is ready
      return;
    } catch (error) {
      // Server not ready yet, wait and retry
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  throw new Error(`Server at ${url} did not start within ${timeout}ms`);
}

/**
 * Add a package directly to Verdaccio storage (for testing)
 * @param storagePath Path to Verdaccio storage
 * @param packageInfo Package information
 */
export async function addPackageToStorage(
  storagePath: string,
  packageInfo: {
    name: string;
    version: string;
    description?: string;
    thonnas?: any;
    dependencies?: Record<string, string>;
  }
): Promise<void> {
  const packageDir = path.join(storagePath, packageInfo.name);
  await fs.ensureDir(packageDir);

  const packageJsonPath = path.join(packageDir, 'package.json');
  
  // Read existing metadata if it exists (for multi-version packages)
  let metadata: any;
  if (await fs.pathExists(packageJsonPath)) {
    metadata = await fs.readJSON(packageJsonPath);
    
    // Add new version to existing metadata
    metadata.versions[packageInfo.version] = {
      name: packageInfo.name,
      version: packageInfo.version,
      description: packageInfo.description || `Test package ${packageInfo.name}`,
      main: 'index.js',
      dist: {
        tarball: `http://localhost:4873/${packageInfo.name}/-/${packageInfo.name.split('/').pop()}-${packageInfo.version}.tgz`,
        shasum: 'abc123',
        size: 1024,
      },
      ...(packageInfo.dependencies && { dependencies: packageInfo.dependencies }),
      ...(packageInfo.thonnas && { thonnas: packageInfo.thonnas }),
    };
    
    // Update dist-tags.latest to the new version
    metadata['dist-tags'].latest = packageInfo.version;
    
    // Update time
    metadata.time.modified = new Date().toISOString();
    metadata.time[packageInfo.version] = new Date().toISOString();
  } else {
    // Create new package metadata file
    metadata = {
      _id: packageInfo.name,
      name: packageInfo.name,
      description: packageInfo.description || `Test package ${packageInfo.name}`,
      'dist-tags': {
        latest: packageInfo.version,
      },
      versions: {
        [packageInfo.version]: {
          name: packageInfo.name,
          version: packageInfo.version,
          description: packageInfo.description || `Test package ${packageInfo.name}`,
          main: 'index.js',
          dist: {
            tarball: `http://localhost:4873/${packageInfo.name}/-/${packageInfo.name.split('/').pop()}-${packageInfo.version}.tgz`,
            shasum: 'abc123',
            size: 1024,
          },
          ...(packageInfo.dependencies && { dependencies: packageInfo.dependencies }),
          ...(packageInfo.thonnas && { thonnas: packageInfo.thonnas }),
        },
      },
      time: {
        created: new Date().toISOString(),
        modified: new Date().toISOString(),
        [packageInfo.version]: new Date().toISOString(),
      },
    };
  }

  await fs.writeJSON(packageJsonPath, metadata, { spaces: 2 });

  // Create a simple tarball with npm standard structure (package/ directory)
  const tempDir = path.join(__dirname, '../temp/storage-pkg', packageInfo.name.replace('/', '-'));
  const packageContentDir = path.join(tempDir, 'package'); // npm standard: all files in package/
  await fs.ensureDir(packageContentDir);

  try {
    const pkgJson = {
      name: packageInfo.name,
      version: packageInfo.version,
      description: packageInfo.description,
      main: 'index.js',
      ...(packageInfo.dependencies && { dependencies: packageInfo.dependencies }),
    };
    await fs.writeJSON(path.join(packageContentDir, 'package.json'), pkgJson, { spaces: 2 });

    const thonnasJson = {
      ...pkgJson,
      thonnas: packageInfo.thonnas || {
        package_type: 'module',
        use_cases: [],
        implements_strategies: [],
      },
    };
    await fs.writeJSON(path.join(packageContentDir, 'thonnas-package.json'), thonnasJson, { spaces: 2 });

    await fs.writeFile(
      path.join(packageContentDir, 'index.js'),
      `module.exports = { name: '${packageInfo.name}' };`
    );

    // Verdaccio serves tarballs from the root package directory, not from a subdirectory
    const tarballFilename = `${packageInfo.name.split('/').pop()}-${packageInfo.version}.tgz`;
    const tarballPath = path.join(packageDir, tarballFilename);

    await tar.create(
      {
        gzip: true,
        file: tarballPath,
        cwd: tempDir,
      },
      ['package'] // Tar the entire 'package/' directory (npm standard)
    );

    console.log(`Package added to storage: ${packageInfo.name}@${packageInfo.version}`);
  } finally {
    await fs.remove(tempDir);
  }
}

/**
 * Publish a test package to Verdaccio using the publish script
 * 
 * This is the CORRECT way to publish packages to Verdaccio - it uses npm publish
 * which ensures Verdaccio properly indexes the package and serves tarballs correctly.
 * 
 * @param registryUrl Registry URL (e.g., http://localhost:4873)
 * @param packageInfo Package information
 * @returns Path to the created package directory
 */
export async function publishTestPackage(
  registryUrl: string,
  packageInfo: PackageInfo
): Promise<string> {
  // Create temporary directory for package
  const tempDir = path.join(__dirname, '../temp/publish-pkg', packageInfo.name.replace(/[@/]/g, '-'));
  await fs.ensureDir(tempDir);

  try {
    // Create package.json
    const pkgJson = {
      name: packageInfo.name,
      version: packageInfo.version,
      description: packageInfo.description || `Test package ${packageInfo.name}`,
      main: 'index.js',
      ...(packageInfo.dependencies && { dependencies: packageInfo.dependencies }),
    };
    await fs.writeJSON(path.join(tempDir, 'package.json'), pkgJson, { spaces: 2 });

    // Create thonnas-package.json
    const thonnasJson = {
      ...pkgJson,
      thonnas: packageInfo.thonnas || {
        package_type: 'module',
        use_cases: [],
        implements_strategies: [],
      },
    };
    await fs.writeJSON(path.join(tempDir, 'thonnas-package.json'), thonnasJson, { spaces: 2 });

    // Create index.js
    await fs.writeFile(
      path.join(tempDir, 'index.js'),
      `module.exports = { name: '${packageInfo.name}' };`
    );

    // Publish using the script from thonnas-internal-utils
    // This is a shared utility script used across multiple Thonnas projects
    const scriptPath = 'C:/code/thonnas-internal-utils/publish-thonnas-package.sh';
    
    // Convert to Unix-style paths (works on Git Bash for Windows and native Unix)
    const toUnixPath = (winPath: string): string => {
      const normalized = winPath.replace(/\\/g, '/');
      // Convert C:/ to /c/ for Git Bash on Windows
      return normalized.replace(/^([A-Za-z]):\//, '/$1/').toLowerCase();
    };
    
    const scriptPathUnix = toUnixPath(scriptPath);
    const tempDirUnix = toUnixPath(tempDir);
    
    console.log(`Publishing ${packageInfo.name}@${packageInfo.version} using script...`);
    console.log(`Script: ${scriptPathUnix}`);
    console.log(`Package dir: ${tempDirUnix}`);
    console.log(`Registry: ${registryUrl}`);
    
    const command = `bash "${scriptPathUnix}" "${tempDirUnix}" "${registryUrl}"`;
    
    try {
      const { stdout, stderr } = await execAsync(command, {
        env: {
          ...process.env,
          NPM_TOKEN: process.env.NPM_TOKEN || '', // Support CI/CD auth
        },
      });
      
      if (stdout) console.log(stdout);
      if (stderr) console.error(stderr);
      
      console.log(`✓ Package published successfully: ${packageInfo.name}@${packageInfo.version}`);
      return tempDir;
    } catch (error: any) {
      console.error(`Failed to publish package: ${error.message}`);
      if (error.stdout) console.log('STDOUT:', error.stdout);
      if (error.stderr) console.error('STDERR:', error.stderr);
      throw new Error(`Failed to publish ${packageInfo.name}@${packageInfo.version}: ${error.message}`);
    }
  } catch (error) {
    // Cleanup on error
    await fs.remove(tempDir);
    throw error;
  }
}

/**
 * Authenticate with Verdaccio for publishing
 * 
 * This sets up authentication for npm publish operations.
 * In tests, we use a simple username/password.
 * 
 * @param registryUrl Registry URL
 */
export async function setupVerdaccioAuth(registryUrl: string): Promise<void> {
  try {
    console.log(`Setting up authentication for ${registryUrl}...`);
    
    const npmrcPath = path.join(os.homedir(), '.npmrc');
    const registryHost = registryUrl.replace(/^https?:\/\//, '');
    
    // Read existing .npmrc if it exists
    let npmrcContent = '';
    if (await fs.pathExists(npmrcPath)) {
      npmrcContent = await fs.readFile(npmrcPath, 'utf-8');
    }
    
    // Check if already configured
    if (npmrcContent.includes(registryHost)) {
      console.log('✓ Already authenticated with registry');
      return;
    }
    
    // For npm v7+, set a fake auth token to bypass internal checks
    // Verdaccio is configured with $anonymous access, so no real auth is needed
    const authLine = `//${registryHost}/:_authToken="fake-auth-token"\n`;
    npmrcContent += `\n# Verdaccio test registry (anonymous access)\n${authLine}`;
    await fs.writeFile(npmrcPath, npmrcContent);
    
    console.log('✓ Authentication setup complete (fake token for anonymous access)');
  } catch (error: any) {
    console.error(`Failed to setup auth: ${error.message}`);
    // Not throwing - auth might already be setup
    console.log('Continuing anyway - auth might already be configured');
  }
}


