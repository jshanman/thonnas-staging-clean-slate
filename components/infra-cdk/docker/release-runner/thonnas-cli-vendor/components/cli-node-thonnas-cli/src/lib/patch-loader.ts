/**
 * Patch Loader
 * 
 * Responsible for reading patch manifests and patch files from extracted packages
 * in the temp workspace (.thonnas/packages/{name-version}/)
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';
import { PatchManifest, Patch, PatchFile } from './types/patch';

export class PatchLoader {
  private packagePath: string;
  private manifest: PatchManifest | null = null;

  constructor(packagePath: string) {
    this.packagePath = packagePath;
  }

  /**
   * Loads and parses the patch manifest from the package
   * @returns Parsed patch manifest
   */
  async loadManifest(): Promise<PatchManifest> {
    const manifestPath = path.join(this.packagePath, 'patches', 'manifest.json');

    try {
      const content = await fs.readFile(manifestPath, 'utf-8');
      this.manifest = JSON.parse(content) as PatchManifest;

      Logger.debug(`Loaded patch manifest for ${this.manifest.package}@${this.manifest.version}`);
      Logger.debug(`Found ${this.manifest.patches.length} patch(es) in manifest`);

      return this.manifest;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      Logger.error(`Failed to load patch manifest from ${manifestPath}: ${errorMessage}`);
      throw new Error(`Could not load patch manifest: ${errorMessage}`);
    }
  }

  /**
   * Gets the initial install patch
   * @returns Initial patch or null if not found
   */
  getInitialPatch(): Patch | null {
    if (!this.manifest) {
      throw new Error('Manifest not loaded. Call loadManifest() first.');
    }

    return this.manifest.patches.find(p => p.type === 'initial') || null;
  }

  /**
   * Finds an incremental patch from one version to another
   * @param fromVersion - Source version
   * @param toVersion - Target version
   * @returns Incremental patch or null if not found
   */
  getIncrementalPatch(fromVersion: string, toVersion: string): Patch | null {
    if (!this.manifest) {
      throw new Error('Manifest not loaded. Call loadManifest() first.');
    }

    return this.manifest.patches.find(
      p =>
        p.type === 'incremental' &&
        p.from_version === fromVersion &&
        p.to_version === toVersion
    ) || null;
  }

  /**
   * Reads the version-level intent documentation
   * @param patch - Patch containing intent_file reference
   * @returns Intent content as string
   */
  async loadIntent(patch: Patch): Promise<string> {
    const intentPath = path.join(this.packagePath, patch.intent_file);

    try {
      const content = await fs.readFile(intentPath, 'utf-8');
      Logger.debug(`Loaded intent from ${patch.intent_file}`);
      return content;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      Logger.warn(`Failed to load intent file ${intentPath}: ${errorMessage}`);
      return ''; // Intent is optional, continue without it
    }
  }

  /**
   * Reads a specific patch file content
   * @param patchFile - Patch file metadata
   * @returns Patch content as string (git diff format with inline intent comments)
   */
  async loadPatchContent(patchFile: PatchFile): Promise<string> {
    const patchPath = path.join(this.packagePath, patchFile.patch_file);

    try {
      const content = await fs.readFile(patchPath, 'utf-8');
      Logger.debug(`Loaded patch from ${patchFile.patch_file}`);
      return content;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      Logger.error(`Failed to load patch file ${patchPath}: ${errorMessage}`);
      throw new Error(`Could not load patch file: ${errorMessage}`);
    }
  }

  /**
   * Validates that all required patch files exist
   * @param patch - Patch to validate
   * @returns True if all files exist, false otherwise
   */
  async validatePatch(patch: Patch): Promise<boolean> {
    const allFiles = [...patch.files, ...patch.external_files];

    for (const file of allFiles) {
      const patchPath = path.join(this.packagePath, file.patch_file);
      if (!(await fs.pathExists(patchPath))) {
        Logger.error(`Missing patch file: ${patchPath}`);
        return false;
      }
    }

    // Validate intent file
    const intentPath = path.join(this.packagePath, patch.intent_file);
    if (!(await fs.pathExists(intentPath))) {
      Logger.warn(`Missing intent file: ${intentPath} (optional, continuing)`);
    }

    return true;
  }

  /**
   * Gets the full package path
   */
  getPackagePath(): string {
    return this.packagePath;
  }

  /**
   * Gets the loaded manifest
   */
  getManifest(): PatchManifest | null {
    return this.manifest;
  }
}


