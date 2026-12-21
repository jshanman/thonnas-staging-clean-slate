/**
 * Installation Tracker
 * 
 * Tracks installed Thonnas packages in .thonnas/installed-packages.json
 * Used for dependency resolution and version management.
 */

import { createHash } from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';

/**
 * What the marketplace declared about a package when it was installed (phase 4b). A paid-on-deploy package is recorded so a later
 * production deploy knows to ask the marketplace; a marketplace that sells nothing records nothing and is never asked. The digest is
 * unkeyed: it catches a careless edit or a changed declaration, not a determined one (the server decides from its own install records).
 */
export interface MonetizationRecord {
  type: string;
  /** The marketplace the package came from (normalized). */
  registry: string;
  digest: string;
}

// @intent The digest of a monetization record, stable across key order and trailing slashes
export function monetizationDigest(registry: string, packageId: string, version: string, type: string): string {
  return createHash('sha256').update(`${registry.trim().replace(/\/+$/, '')}|${packageId}@${version}|${type}`).digest('hex');
}

export interface MonetizedRecord {
  name: string;
  version: string;
  record: MonetizationRecord;
  intact: boolean;
}

/**
 * Record types a production deploy is authorized against. `revenue_share` (phase 6) is not charged, but a production deploy needs the
 * owner's Thonnas plan, so the gate must ask the marketplace for it too.
 */
export const DEPLOY_RECORD_TYPES: readonly string[] = ['one_time_deploy', 'subscription_deploy', 'revenue_share'];
/** Record types that keep a subscription alive only while the project still deploys the package (the heartbeat). */
export const RECURRING_RECORD_TYPES: readonly string[] = ['subscription_install', 'subscription_deploy'];

export interface InstalledPackage {
  name: string;
  version: string;
  installedAt: string;
  dependencies?: Record<string, string>;
  'dependencies-one-of'?: Record<string, string[]>;
  resolvedOneOf?: Record<string, string>; // Track which one-of choices were made
  /** Present only for a package the marketplace declared as paid-on-deploy. */
  monetization?: MonetizationRecord;
  /**
   * Global installs only: false when the package was pulled in as a dependency of another lib
   * (so `lib remove` can prune it). Absent or true means requested directly.
   */
  direct?: boolean;
}

export interface InstalledPackagesManifest {
  version: string;
  packages: Record<string, InstalledPackage>; // Key is package name
}

export class InstallationTracker {
  private projectRoot: string;
  private manifestPath: string;

  constructor(projectRoot?: string) {
    this.projectRoot = projectRoot || process.cwd();
    this.manifestPath = path.join(this.projectRoot, '.thonnas', 'installed-packages.json');
  }

  /**
   * Check if a package is installed
   */
  async isInstalled(name: string, version?: string): Promise<boolean> {
    const manifest = await this.loadManifest();
    const installed = manifest.packages[name];

    if (!installed) {
      return false;
    }

    // If version specified, check exact match
    if (version) {
      return installed.version === version;
    }

    return true;
  }

  /**
   * Get installed package info
   */
  async getInstalled(name: string): Promise<InstalledPackage | null> {
    const manifest = await this.loadManifest();
    return manifest.packages[name] || null;
  }

  /**
   * Get all installed packages
   */
  async getAllInstalled(): Promise<Record<string, InstalledPackage>> {
    const manifest = await this.loadManifest();
    return manifest.packages;
  }

  /**
   * Record a package installation
   */
  async recordInstallation(pkg: InstalledPackage): Promise<void> {
    Logger.verbose(`Tracking installation: ${pkg.name}@${pkg.version}`);

    const manifest = await this.loadManifest();
    // A package recorded as monetized keeps its record when it is installed again without a declaration (the author changed it to
    // free): the terms locked at install still apply on the server, so the deploy gate must keep asking. Only removing the package
    // clears the record. The digest follows the new version.
    const previous = manifest.packages[pkg.name]?.monetization;
    const monetization =
      pkg.monetization ?? (previous ? { ...previous, digest: monetizationDigest(previous.registry, pkg.name, pkg.version, previous.type) } : undefined);
    manifest.packages[pkg.name] = {
      ...pkg,
      ...(monetization ? { monetization } : {}),
      installedAt: new Date().toISOString(),
    };

    await this.saveManifest(manifest);
    Logger.verbose(`✓ Installation tracked: ${pkg.name}@${pkg.version}`);
  }

  /**
   * The monetized records of the project (phase 4b): each with whether its digest still matches its fields. A record whose digest does
   * not match was edited or written by something else; the deploy gate still asks the marketplace and warns.
   */
  async monetizedRecords(): Promise<MonetizedRecord[]> {
    const manifest = await this.loadManifest();
    const out: MonetizedRecord[] = [];
    for (const pkg of Object.values(manifest.packages)) {
      const r = pkg.monetization;
      if (!r || typeof r.type !== 'string' || typeof r.registry !== 'string' || typeof r.digest !== 'string') continue;
      out.push({ name: pkg.name, version: pkg.version, record: r, intact: r.digest === monetizationDigest(r.registry, pkg.name, pkg.version, r.type) });
    }
    return out;
  }

  /**
   * The records a production deploy is authorized against (phase 5b): paid-on-deploy packages, one-time or subscription. A project with
   * only a subscribe-on-install record is not in this list, so the deploy gate makes no authorization call for it.
   */
  // @intent Return only the records the deploy gate asks the marketplace about
  async deployRecords(): Promise<MonetizedRecord[]> {
    return (await this.monetizedRecords()).filter((r) => DEPLOY_RECORD_TYPES.includes(r.record.type));
  }

  /**
   * The recurring records of the project (phase 5b): any one of them makes a successful production deploy send the heartbeat.
   */
  // @intent Return only the records whose presence triggers the deploy heartbeat
  async recurringRecords(): Promise<MonetizedRecord[]> {
    return (await this.monetizedRecords()).filter((r) => RECURRING_RECORD_TYPES.includes(r.record.type));
  }

  /**
   * Remove a package from tracking
   */
  async removeInstallation(name: string): Promise<void> {
    Logger.verbose(`Removing installation tracking: ${name}`);

    const manifest = await this.loadManifest();
    delete manifest.packages[name];

    await this.saveManifest(manifest);
    Logger.verbose(`✓ Installation tracking removed: ${name}`);
  }

  /**
   * Check if any of the given packages is installed (for one-of resolution)
   */
  async findInstalledOption(options: string[]): Promise<string | null> {
    const manifest = await this.loadManifest();

    for (const option of options) {
      if (manifest.packages[option]) {
        return option;
      }
    }

    return null;
  }

  /**
   * Record one-of resolution choice
   */
  async recordOneOfChoice(packageName: string, group: string, choice: string): Promise<void> {
    Logger.verbose(`Recording one-of choice: ${packageName} - ${group} = ${choice}`);

    const manifest = await this.loadManifest();
    const pkg = manifest.packages[packageName];

    if (!pkg) {
      throw new Error(`Package ${packageName} not found in installation manifest`);
    }

    if (!pkg.resolvedOneOf) {
      pkg.resolvedOneOf = {};
    }

    pkg.resolvedOneOf[group] = choice;
    await this.saveManifest(manifest);
  }

  /**
   * Load installation manifest
   */
  private async loadManifest(): Promise<InstalledPackagesManifest> {
    // Ensure .thonnas directory exists
    await fs.ensureDir(path.dirname(this.manifestPath));

    // Check if manifest exists
    if (!(await fs.pathExists(this.manifestPath))) {
      // Create empty manifest
      return {
        version: '1.0',
        packages: {},
      };
    }

    try {
      return await fs.readJSON(this.manifestPath);
    } catch (error) {
      Logger.warn(`Failed to read installation manifest: ${error}`);
      // Return empty manifest on error
      return {
        version: '1.0',
        packages: {},
      };
    }
  }

  /**
   * Save installation manifest
   */
  private async saveManifest(manifest: InstalledPackagesManifest): Promise<void> {
    await fs.ensureDir(path.dirname(this.manifestPath));
    await fs.writeJSON(this.manifestPath, manifest, { spaces: 2 });
  }

  /**
   * Clear all installation tracking (for testing)
   */
  async clear(): Promise<void> {
    const manifest: InstalledPackagesManifest = {
      version: '1.0',
      packages: {},
    };
    await this.saveManifest(manifest);
  }
}


