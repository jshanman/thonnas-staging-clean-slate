/**
 * Package Extractor - Extract tarballs and validate package structure
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as tar from 'tar';
import { Logger } from './logger';
import { PackageParser } from './package-parser';

/**
 * Error thrown when package extraction fails
 */
export class ExtractionError extends Error {
  constructor(message: string, public readonly tarballPath?: string) {
    super(message);
    this.name = 'ExtractionError';
  }
}

/**
 * Package Extractor - Extracts and validates Thonnas packages
 */
export class PackageExtractor {
  /**
   * Extract a package tarball
   * @param tarballPath Path to the tarball file
   * @param extractTo Directory to extract to
   * @param options Extraction options
   * @returns Path to extracted package directory
   * @throws ExtractionError if extraction or validation fails
   */
  static async extractPackage(
    tarballPath: string,
    extractTo: string,
    options: {
      validate?: boolean; // Whether to validate package structure (default: true)
      cleanup?: boolean; // Whether to cleanup on error (default: true)
    } = {}
  ): Promise<string> {
    const validate = options.validate !== false;
    const cleanup = options.cleanup !== false;

    Logger.info(`Extracting package: ${tarballPath}`);
    Logger.debug(`Extract destination: ${extractTo}`);

    // Check if tarball exists
    if (!(await fs.pathExists(tarballPath))) {
      throw new ExtractionError(`Tarball not found: ${tarballPath}`, tarballPath);
    }

    // Check if tarball is a valid file (not directory)
    const tarballStats = await fs.stat(tarballPath);
    if (!tarballStats.isFile()) {
      throw new ExtractionError(`Not a file: ${tarballPath}`, tarballPath);
    }

    // Ensure extraction directory exists
    await fs.ensureDir(extractTo);

    try {
      // Extract tarball
      await tar.extract({
        file: tarballPath,
        cwd: extractTo,
        strip: 1, // Strip the top-level "package" directory from npm tarballs
      });

      Logger.debug('Tarball extracted successfully');

      // Validate package structure if requested
      if (validate) {
        await PackageExtractor.validatePackageStructure(extractTo);
      }

      Logger.info(`Package extracted to: ${extractTo}`);
      return extractTo;
    } catch (error) {
      Logger.error(`Extraction failed: ${(error as Error).message}`);

      // Cleanup on error if requested
      if (cleanup) {
        await PackageExtractor.cleanupExtraction(extractTo);
      }

      throw new ExtractionError(
        `Failed to extract ${path.basename(tarballPath)}: ${(error as Error).message}`,
        tarballPath
      );
    }
  }

  /**
   * Extract a package tarball synchronously
   * @param tarballPath Path to the tarball file
   * @param extractTo Directory to extract to
   * @param options Extraction options
   * @returns Path to extracted package directory
   * @throws ExtractionError if extraction or validation fails
   */
  static extractPackageSync(
    tarballPath: string,
    extractTo: string,
    options: {
      validate?: boolean;
      cleanup?: boolean;
    } = {}
  ): string {
    const validate = options.validate !== false;
    const cleanup = options.cleanup !== false;

    Logger.info(`Extracting package: ${tarballPath}`);
    Logger.debug(`Extract destination: ${extractTo}`);

    // Check if tarball exists
    if (!fs.pathExistsSync(tarballPath)) {
      throw new ExtractionError(`Tarball not found: ${tarballPath}`, tarballPath);
    }

    // Check if tarball is a valid file (not directory)
    const tarballStats = fs.statSync(tarballPath);
    if (!tarballStats.isFile()) {
      throw new ExtractionError(`Not a file: ${tarballPath}`, tarballPath);
    }

    // Ensure extraction directory exists
    fs.ensureDirSync(extractTo);

    try {
      // Extract tarball synchronously
      tar.extract({
        file: tarballPath,
        cwd: extractTo,
        strip: 1,
        sync: true,
      });

      Logger.debug('Tarball extracted successfully');

      // Validate package structure if requested
      if (validate) {
        PackageExtractor.validatePackageStructureSync(extractTo);
      }

      Logger.info(`Package extracted to: ${extractTo}`);
      return extractTo;
    } catch (error) {
      Logger.error(`Extraction failed: ${(error as Error).message}`);

      // Cleanup on error if requested
      if (cleanup) {
        PackageExtractor.cleanupExtractionSync(extractTo);
      }

      throw new ExtractionError(
        `Failed to extract ${path.basename(tarballPath)}: ${(error as Error).message}`,
        tarballPath
      );
    }
  }

  /**
   * Validate package structure after extraction
   * @param extractedPath Path to extracted package
   * @throws ExtractionError if validation fails
   * @private
   */
  private static async validatePackageStructure(extractedPath: string): Promise<void> {
    Logger.debug('Validating package structure...');

    // Check if thonnas-package.json exists
    const packageJsonPath = path.join(extractedPath, 'thonnas-package.json');
    if (!(await fs.pathExists(packageJsonPath))) {
      throw new ExtractionError(
        'Invalid package: missing thonnas-package.json',
        extractedPath
      );
    }

    // Try to parse and validate thonnas-package.json
    try {
      await PackageParser.parseThonnasPackage(packageJsonPath);
      Logger.debug('Package structure validated successfully');
    } catch (error) {
      throw new ExtractionError(
        `Invalid package: ${(error as Error).message}`,
        extractedPath
      );
    }
  }

  /**
   * Validate package structure after extraction (synchronous)
   * @param extractedPath Path to extracted package
   * @throws ExtractionError if validation fails
   * @private
   */
  private static validatePackageStructureSync(extractedPath: string): void {
    Logger.debug('Validating package structure...');

    // Check if thonnas-package.json exists
    const packageJsonPath = path.join(extractedPath, 'thonnas-package.json');
    if (!fs.pathExistsSync(packageJsonPath)) {
      throw new ExtractionError(
        'Invalid package: missing thonnas-package.json',
        extractedPath
      );
    }

    // Try to parse and validate thonnas-package.json
    try {
      PackageParser.parseThonnasPackageSync(packageJsonPath);
      Logger.debug('Package structure validated successfully');
    } catch (error) {
      throw new ExtractionError(
        `Invalid package: ${(error as Error).message}`,
        extractedPath
      );
    }
  }

  /**
   * Cleanup extracted files on error
   * @param extractedPath Path to extracted package
   * @private
   */
  private static async cleanupExtraction(extractedPath: string): Promise<void> {
    try {
      Logger.debug(`Cleaning up extraction directory: ${extractedPath}`);
      await fs.remove(extractedPath);
      Logger.debug('Cleanup successful');
    } catch (error) {
      Logger.warn(`Failed to cleanup extraction: ${(error as Error).message}`);
    }
  }

  /**
   * Cleanup extracted files on error (synchronous)
   * @param extractedPath Path to extracted package
   * @private
   */
  private static cleanupExtractionSync(extractedPath: string): void {
    try {
      Logger.debug(`Cleaning up extraction directory: ${extractedPath}`);
      fs.removeSync(extractedPath);
      Logger.debug('Cleanup successful');
    } catch (error) {
      Logger.warn(`Failed to cleanup extraction: ${(error as Error).message}`);
    }
  }

  /**
   * Get supported tarball extensions
   * @returns Array of supported extensions
   */
  static getSupportedExtensions(): string[] {
    return ['.tgz', '.tar.gz', '.tar'];
  }

  /**
   * Check if a file is a valid tarball
   * @param filePath Path to file
   * @returns true if file has valid tarball extension
   */
  static isTarball(filePath: string): boolean {
    const ext = path.extname(filePath).toLowerCase();
    const doubleExt = filePath.slice(-7).toLowerCase(); // Check for .tar.gz

    return (
      PackageExtractor.getSupportedExtensions().includes(ext) ||
      doubleExt === '.tar.gz'
    );
  }
}


