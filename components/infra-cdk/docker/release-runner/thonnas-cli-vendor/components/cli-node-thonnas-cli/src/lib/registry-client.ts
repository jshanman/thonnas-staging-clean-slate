/**
 * Registry Client - Interact with the Thonnas package registry
 */

import axios, { AxiosInstance, AxiosError } from 'axios';
import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';
import { PackageCache, CachedPackageMetadata } from './package-cache';
import { DEFAULT_REGISTRY_URL } from '../generated/default-preferences.generated';

/**
 * Package metadata from registry
 */
export interface RegistryPackageMetadata extends CachedPackageMetadata {
  name: string;
  version: string;
  description?: string;
  keywords?: string[];
  author?: string;
  license?: string;
  repository?: string;
  homepage?: string;
  dist: {
    tarball: string;
    shasum: string;
    size: number;
    integrity?: string;
    fileCount?: number;
    unpackedSize?: number;
  };
  /** Root-only install graph dependencies (never under thonnas). */
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  /** Root-only one-of groups (never under thonnas). */
  'dependencies-one-of'?: Record<string, string[]>;
  thonnas?: any;
}

/**
 * Full package document from registry (all versions)
 * This is what npm/Verdaccio returns from GET /{package}
 */
export interface RegistryPackageDocument {
  _id?: string;
  _rev?: string;
  name: string;
  description?: string;
  'dist-tags': {
    latest: string;
    [tag: string]: string;
  };
  versions: {
    [version: string]: RegistryPackageMetadata;
  };
  time?: {
    created: string;
    modified: string;
    [version: string]: string;
  };
  readme?: string;
  maintainers?: Array<{ name: string; email: string }>;
  author?: any;
  repository?: any;
  keywords?: string[];
  license?: string;
}

/**
 * Package search result
 */
export interface RegistrySearchResult {
  name: string;
  version: string;
  description?: string;
  keywords?: string[];
}

/**
 * npm registry v1 search response
 */
interface SearchResponse {
  objects: Array<{
    package: {
      name: string;
      scope?: string;
      version: string;
      description?: string;
      keywords?: string[];
      date?: string;
      links?: {
        npm?: string;
        homepage?: string;
        repository?: string;
        bugs?: string;
      };
      author?: { name: string };
      publisher?: { username: string; email: string };
      maintainers?: Array<{ username: string; email: string }>;
    };
    flags?: { unstable?: boolean };
    score?: {
      final: number;
      detail: {
        quality: number;
        popularity: number;
        maintenance: number;
      };
    };
    searchScore?: number;
  }>;
  total: number;
  time: string;
}

/**
 * Registry client configuration options
 */
export interface RegistryClientOptions {
  registryUrl?: string;
  authToken?: string;
  timeout?: number;
  maxRetries?: number;
  cache?: PackageCache;
}

export interface PublishResult {
  ok: boolean;
  package: string;
  version: string;
  registryUrl: string;
  /** @intent Real resulting approval state from the marketplace's PackageListing row, when the
   * registry returns one (Phase 8) -- absent for registries that don't send it. */
  listingState?: 'listed' | 'installable';
}

export interface PublishOptions {
  onProgress?: (percent: number) => void;
}

/**
 * Error thrown when registry operations fail
 */
export class RegistryError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly packageName?: string
  ) {
    super(message);
    this.name = 'RegistryError';
  }
}

/**
 * Registry Client - Fetches packages from the Thonnas registry
 */
export class RegistryClient {
  private client: AxiosInstance;
  private registryUrl: string;
  private authToken?: string;
  private maxRetries: number;
  private cache: PackageCache;

  /**
   * Create a new registry client
   * @param options Client configuration options
   */
  constructor(options: RegistryClientOptions = {}) {
    this.registryUrl = options.registryUrl || DEFAULT_REGISTRY_URL;

    this.authToken = options.authToken || process.env.THONNAS_AUTH_TOKEN;
    this.maxRetries = options.maxRetries || 3;
    this.cache = options.cache || new PackageCache();

    // Create axios instance with defaults
    this.client = axios.create({
      baseURL: this.registryUrl,
      timeout: options.timeout || 30000, // 30 seconds
      headers: {
        'User-Agent': 'thonnas-cli',
        Accept: 'application/json',
        ...(this.authToken && { Authorization: `Bearer ${this.authToken}` }),
      },
    });

    // Add request interceptor for logging
    this.client.interceptors.request.use((config) => {
      Logger.debug(`Registry request: ${config.method?.toUpperCase()} ${config.url}`);
      return config;
    });

    // Add response interceptor for error handling
    this.client.interceptors.response.use(
      (response) => response,
      (error: AxiosError) => {
        // Let the retry logic handle the error
        return Promise.reject(error);
      }
    );

    Logger.debug(`Registry client initialized (URL: ${this.registryUrl})`);
  }

  /**
   * Resolve package metadata from registry
   * @param name Package name (e.g., "@thonnas/tm-user")
   * @param version Optional version (latest, specific, or range)
   * @returns Package metadata
   * @throws RegistryError if package not found or network error
   */
  // @intent Parse scoped package name into scope (without @) and bare name for marketplace URL construction
  private parseScopedName(name: string): { scope: string; packageName: string } | null {
    const match = name.match(/^@([^/]+)\/(.+)$/);
    if (!match) return null;
    return { scope: match[1], packageName: match[2] };
  }

  // @intent Build marketplace-compatible URL path for a package (L-53: scope without @ prefix)
  private buildRegistryPath(name: string): string {
    const parsed = this.parseScopedName(name);
    if (parsed) {
      return `/registry/${parsed.scope}/${parsed.packageName}`;
    }
    return `/registry/${encodeURIComponent(name)}`;
  }

  async resolvePackage(
    name: string,
    version: string = 'latest'
  ): Promise<RegistryPackageMetadata> {
    Logger.info(`Resolving package: ${name}@${version}`);

    // Check cache first (only for specific versions, not "latest")
    if (version !== 'latest' && !this.isVersionRange(version)) {
      const cached = this.cache.get(name, version);
      if (cached) {
        Logger.debug(`Using cached metadata for ${name}@${version}`);
        return cached as RegistryPackageMetadata;
      }
    }

    let metadata: RegistryPackageMetadata;
    const registryPath = this.buildRegistryPath(name);

    if (version === 'latest' || this.isVersionRange(version)) {
      // For 'latest' or ranges, fetch full package document and extract version
      // GET /registry/{scope}/{name}
      const packageDoc = await this.fetchWithRetry<RegistryPackageDocument>(
        registryPath
      );

      // Resolve version from dist-tags or versions
      let resolvedVersion: string;
      if (version === 'latest') {
        resolvedVersion = packageDoc['dist-tags']?.latest;
        if (!resolvedVersion) {
          const versions = Object.keys(packageDoc.versions).sort();
          resolvedVersion = versions[versions.length - 1];
        }
      } else if (packageDoc['dist-tags'][version]) {
        resolvedVersion = packageDoc['dist-tags'][version];
      } else {
        Logger.warn(`Version range resolution not yet implemented, using latest`);
        resolvedVersion = packageDoc['dist-tags']?.latest;
      }

      metadata = packageDoc.versions[resolvedVersion];
      if (!metadata) {
        throw new RegistryError(
          `Version ${resolvedVersion} not found for package ${name}`,
          404,
          name
        );
      }
    } else {
      // For specific version, request directly
      // GET /registry/{scope}/{name} and extract the version
      const packageDoc = await this.fetchWithRetry<RegistryPackageDocument>(
        registryPath
      );
      metadata = packageDoc.versions[version];
      if (!metadata) {
        throw new RegistryError(
          `Version ${version} not found for package ${name}`,
          404,
          name
        );
      }
    }

    // @intent Ensure dist.tarball exists — legacy publishes may omit it; construct from registry URL
    if (!metadata.dist || !metadata.dist.tarball) {
      const parsed = this.parseScopedName(name);
      const baseUrl = this.registryUrl.replace(/\/$/, '');
      const scope = parsed?.scope || 'thonnas';
      const pkgName = parsed?.packageName || name.replace(/^@[^/]+\//, '');
      const filename = `${pkgName}-${metadata.version}.tgz`;
      metadata = {
        ...metadata,
        dist: {
          ...(metadata.dist || {}),
          tarball: `${baseUrl}/registry/${scope}/${pkgName}/-/${filename}`,
          shasum: (metadata.dist as any)?.shasum || '',
          size: (metadata.dist as any)?.size || 0,
        },
      };
      Logger.debug(`Constructed tarball URL (dist was missing): ${metadata.dist.tarball}`);
    }

    // Cache the result (if specific version)
    if (metadata.version && !this.isVersionRange(version)) {
      await this.cache.set(name, metadata.version, metadata);
    }

    return metadata;
  }

  /**
   * Download package tarball from registry
   * @param name Package name
   * @param version Package version (must be specific version, not "latest")
   * @param downloadPath Path to save tarball
   * @returns Path to downloaded tarball
   * @throws RegistryError if download fails
   */
  async downloadPackage(
    name: string,
    version: string,
    downloadPath: string
  ): Promise<string> {
    Logger.info(`Downloading package: ${name}@${version}`);

    // Ensure version is specific
    if (version === 'latest' || this.isVersionRange(version)) {
      throw new RegistryError(
        `Cannot download with version "${version}". Resolve to specific version first.`,
        undefined,
        name
      );
    }

    // Get package metadata to find tarball URL
    const metadata = await this.resolvePackage(name, version);

    if (!metadata.dist || !metadata.dist.tarball) {
      throw new RegistryError(
        `Package ${name}@${version} has no tarball URL`,
        undefined,
        name
      );
    }

    // Ensure download directory exists
    await fs.ensureDir(path.dirname(downloadPath));

    // Download tarball with retries
    try {
      const response = await this.fetchWithRetry<ArrayBuffer>(
        metadata.dist.tarball,
        undefined,
        { responseType: 'arraybuffer' }
      );

      // Write to file
      await fs.writeFile(downloadPath, Buffer.from(response));

      Logger.info(`Downloaded ${name}@${version} to ${downloadPath}`);
      return downloadPath;
    } catch (error) {
      throw new RegistryError(
        `Failed to download ${name}@${version}: ${(error as Error).message}`,
        undefined,
        name
      );
    }
  }

  /**
   * Download tarball from URL
   * @param tarballUrl Full URL to tarball
   * @param downloadPath Local path to save tarball
   * @returns Path to downloaded tarball
   * @throws RegistryError if download fails
   */
  // @intent Rewrite Docker-internal Verdaccio URLs to marketplace proxy paths (L-53: scope without @)
  private rewriteTarballUrl(tarballUrl: string): string {
    const dockerInternalPatterns = [
      /^https?:\/\/verdaccio:\d+/,
      /^https?:\/\/localhost:4873/,
      /^https?:\/\/dependency-manager-verdaccio:\d+/,
      /^https?:\/\/thonnas-dependency-manager-verdaccio:\d+/,
    ];
    for (const pattern of dockerInternalPatterns) {
      if (pattern.test(tarballUrl)) {
        let rewritten = tarballUrl.replace(pattern, this.registryUrl);
        // Convert npm-style /@scope/name/-/file to marketplace-style /registry/scope/name/-/file
        rewritten = rewritten.replace(/\/@([^/]+)\//, '/registry/$1/');
        Logger.debug(`Rewrote tarball URL: ${tarballUrl} → ${rewritten}`);
        return rewritten;
      }
    }
    return tarballUrl;
  }

  async downloadTarball(tarballUrl: string, downloadPath: string): Promise<string> {
    const resolvedUrl = this.rewriteTarballUrl(tarballUrl);
    Logger.verbose(`Downloading tarball from: ${resolvedUrl}`);

    // @intent Ensure download directory exists
    await fs.ensureDir(path.dirname(downloadPath));

    try {
      // @intent Download with axios directly (not through fetchWithRetry which adds baseURL)
      const response = await axios.get(resolvedUrl, {
        responseType: 'arraybuffer',
        timeout: 60000, // 60 seconds for large tarballs
        headers: {
          'User-Agent': 'thonnas-cli',
          ...(this.authToken && { Authorization: `Bearer ${this.authToken}` }),
        },
      });

      // @intent Write binary data to file
      await fs.writeFile(downloadPath, Buffer.from(response.data));

      Logger.verbose(`✓ Downloaded to: ${downloadPath}`);
      return downloadPath;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new RegistryError(
          `Failed to download tarball from ${resolvedUrl}: ${error.message}`,
          error.response?.status
        );
      }
      throw new RegistryError(
        `Failed to download tarball: ${(error as Error).message}`
      );
    }
  }

  /**
   * Search for packages in registry
   * @param query Search query
   * @param options Search options
   * @returns Array of search results
   */
  async search(
    query: string,
    options: { limit?: number; offset?: number } = {}
  ): Promise<RegistrySearchResult[]> {
    Logger.info(`Searching for: ${query}`);

    // Use npm registry v1 search API
    // GET /-/v1/search?text={query}&size={limit}&from={offset}
    const response = await this.fetchWithRetry<SearchResponse>(
      '/-/v1/search',
      {
        text: query,          // Changed from 'q' to 'text'
        size: options.limit || 20,    // Changed from 'limit' to 'size'
        from: options.offset || 0,    // Changed from 'offset' to 'from'
      }
    );

    // Extract packages from response.objects
    const results: RegistrySearchResult[] = response.objects.map((obj) => ({
      name: obj.package.name,
      version: obj.package.version,
      description: obj.package.description,
      keywords: obj.package.keywords,
    }));

    Logger.debug(`Found ${results.length} results for: ${query}`);
    return results;
  }

  // @intent Publish a tarball to the registry via PUT with npm-compatible body
  async publishPackage(
    tarballPath: string,
    metadata: { name: string; version: string; scope?: string },
    options: PublishOptions = {}
  ): Promise<PublishResult> {
    if (!this.authToken) {
      throw new RegistryError(
        'Authentication required. Run `thonnas login` or set THONNAS_REGISTRY_AUTH_TOKEN.',
        401
      );
    }

    if (!(await fs.pathExists(tarballPath))) {
      throw new RegistryError(
        `Tarball not found: ${tarballPath}`,
        undefined,
        metadata.name
      );
    }

    const tarballBuffer = await fs.readFile(tarballPath);
    const tarballBase64 = tarballBuffer.toString('base64');
    const filename = path.basename(tarballPath);
    const packageName = metadata.scope
      ? `@${metadata.scope}/${metadata.name}`
      : `@thonnas/${metadata.name}`;

    if (options.onProgress) options.onProgress(10);

    const scope = metadata.scope || 'thonnas';
    const baseUrl = this.registryUrl.replace(/\/$/, '');
    const tarballUrl = `${baseUrl}/registry/${scope}/${metadata.name}/-/${filename}`;
    const shasum = crypto.createHash('sha1').update(tarballBuffer).digest('hex'); // npm-style sha1 of tarball

    const body = {
      name: packageName,
      'dist-tags': { latest: metadata.version },
      versions: {
        [metadata.version]: {
          name: packageName,
          version: metadata.version,
          dist: {
            tarball: tarballUrl,
            shasum,
          },
        },
      },
      _attachments: {
        [filename]: {
          content_type: 'application/octet-stream',
          data: tarballBase64,
          length: tarballBuffer.length,
        },
      },
    };

    if (options.onProgress) options.onProgress(30);

    const publishUrl = `/registry/${scope}/${metadata.name}`;
    const resultRegistryUrl = `${this.registryUrl}/registry/${scope}/${metadata.name}`;
    const result = await this.putWithRetry(publishUrl, body, packageName, metadata.version, resultRegistryUrl);

    if (options.onProgress) options.onProgress(100);

    return result;
  }

  // @intent PUT with retry, mapping HTTP errors to domain-specific RegistryErrors
  private async putWithRetry(
    url: string,
    body: any,
    packageName: string,
    version: string,
    resultRegistryUrl?: string
  ): Promise<PublishResult> {
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        Logger.debug(`PUT ${url} (attempt ${attempt}/${this.maxRetries})`);
        const response = await this.client.put(url, body);

        // @intent Read back the real resulting approval state the registry just computed
        // (Phase 8) -- older/other registries that don't send this field leave it undefined,
        // never an error.
        const listingState = response?.data?.thonnasListingState;

        return {
          ok: true,
          package: packageName,
          version,
          registryUrl: resultRegistryUrl || `${this.registryUrl}${url}`,
          ...(listingState === 'listed' || listingState === 'installable' ? { listingState } : {}),
        };
      } catch (error) {
        lastError = error as Error;

        if (axios.isAxiosError(error)) {
          const status = error.response?.status;

          if (status === 409) {
            throw new RegistryError(
              `Version ${version} already exists for ${packageName}. Bump version in thonnas-package.json.`,
              409,
              packageName
            );
          }
          if (status === 401 || status === 403) {
            throw new RegistryError(
              'Token expired or invalid. Run `thonnas login`.',
              status,
              packageName
            );
          }
          if (status === 502 || status === 503) {
            throw new RegistryError(
              'Registry backend unavailable. The marketplace cannot reach Verdaccio.',
              status,
              packageName
            );
          }
        }

        if (attempt < this.maxRetries) {
          const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
          Logger.debug(`Retrying in ${delay}ms...`);
          await this.delay(delay);
        }
      }
    }

    throw new RegistryError(
      `Publish failed after ${this.maxRetries} attempts: ${lastError?.message}`,
      undefined,
      packageName
    );
  }

  /**
   * Fetch data from registry with retry logic
   * @param url URL to fetch (can be relative or absolute)
   * @param params Query parameters
   * @param config Additional axios config
   * @returns Response data
   * @private
   */
  private async fetchWithRetry<T>(
    url: string,
    params?: Record<string, any>,
    config?: any
  ): Promise<T> {
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        Logger.debug(`Fetching ${url} (attempt ${attempt}/${this.maxRetries})`);

        const response = await this.client.get<T>(url, {
          params,
          ...config,
        });

        return response.data;
      } catch (error) {
        lastError = error as Error;

        // Don't retry on 404 or auth errors
        if (axios.isAxiosError(error)) {
          const status = error.response?.status;
          if (status === 404 || status === 401 || status === 403) {
            this.handleAxiosError(error);
          }
        }

        // Wait before retrying (exponential backoff)
        if (attempt < this.maxRetries) {
          const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
          Logger.debug(`Retrying in ${delay}ms...`);
          await this.delay(delay);
        }
      }
    }

    // @intent Differentiate marketplace unreachable (ECONNREFUSED) from other failures (AC-PM-2.7)
    if (lastError && (lastError as any).code === 'ECONNREFUSED') {
      throw new RegistryError(
        `Marketplace unreachable at ${this.registryUrl}. Is the marketplace running?`,
        undefined,
        url
      );
    }
    const fullUrl = url.startsWith('http') ? url : `${this.registryUrl.replace(/\/$/, '')}${url.startsWith('/') ? url : `/${url}`}`;
    const statusHint = axios.isAxiosError(lastError) && lastError.response?.status === 500
      ? ' (marketplace returned 500 — check marketplace logs and that GET /registry/{scope}/{name} returns npm-style package document)'
      : '';
    throw new RegistryError(
      `Failed after ${this.maxRetries} attempts: ${lastError?.message}. Requested URL: ${fullUrl}${statusHint}`
    );
  }

  /**
   * Handle axios errors and convert to RegistryError
   * @param error Axios error
   * @private
   */
  private handleAxiosError(error: AxiosError): void {
    if (error.response) {
      const status = error.response.status;
      const message = (error.response.data as any)?.message || error.message;
      const url = error.config?.url || '';

      Logger.error(`Registry error (${status}): ${message}`);

      // @intent Provide actionable error messages per AC-PM-2.7
      if (status === 404) {
        throw new RegistryError(`Package not found in marketplace: ${url}`, 404);
      } else if (status === 401 || status === 403) {
        throw new RegistryError('Authentication required', status);
      } else {
        throw new RegistryError(`Registry error: ${message}`, status);
      }
    } else if (error.request) {
      // Request made but no response
      Logger.error('No response from registry');
      throw new RegistryError('No response from registry');
    } else {
      // Error setting up request
      Logger.error(`Registry client error: ${error.message}`);
      throw new RegistryError(`Client error: ${error.message}`);
    }
  }

  /**
   * Check if a version string is a version range
   * @param version Version string
   * @returns true if version is a range
   * @private
   */
  private isVersionRange(version: string): boolean {
    // Check for range operators: ^, ~, >, <, >=, <=, *, x, X
    return /[\^~><\*xX]/.test(version) || version.includes(' - ');
  }

  /**
   * Delay for a specified time
   * @param ms Milliseconds to delay
   * @returns Promise that resolves after delay
   * @private
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Get the registry URL
   * @returns Registry URL
   */
  getRegistryUrl(): string {
    return this.registryUrl;
  }

  /**
   * Check if client is authenticated
   * @returns true if auth token is set
   */
  isAuthenticated(): boolean {
    return !!this.authToken;
  }
}


