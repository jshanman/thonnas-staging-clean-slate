/**
 * Requirement Aggregator
 * 
 * Aggregates doctor requirements from all discovered components/modules.
 * Handles deduplication, version merging, and keyword exclusion.
 */

import {
  DiscoveredItem,
  AggregatedRequirement,
  ParsedDoctorRequirements,
  AggregationOptions,
  Platform,
} from '../types';
import { PackageParser as DoctorPackageParser } from './package-parser';
import { matchesPlatform } from '../utils/platform';
import { getHigherVersion } from '../utils/version';

export class RequirementAggregator {
  private readonly parser = new DoctorPackageParser();

  constructor(private readonly options: AggregationOptions) {}

  /**
   * Aggregate requirements from all discovered items
   */
  aggregate(items: DiscoveredItem[]): AggregatedRequirement[] {
    const requirements: Map<string, AggregatedRequirement> = new Map();

    for (const item of items) {
      // Check if this item should be excluded based on keywords
      if (this.shouldExclude(item)) {
        continue;
      }

      // Parse requirements from the package
      const parsed = this.parser.parse(item.package);
      const ownerName = this.getOwnerName(item);

      // Process simple engines (npm-style)
      this.processSimpleEngines(parsed, ownerName, requirements);

      // Process extended engines (thonnas.doctor.engines)
      this.processExtendedEngines(parsed, ownerName, requirements);

      // Process services
      this.processServices(parsed, ownerName, requirements);

      // Process env vars
      this.processEnv(parsed, ownerName, requirements);
    }

    return Array.from(requirements.values());
  }

  /**
   * Check if an item should be excluded based on keywords
   */
  private shouldExclude(item: DiscoveredItem): boolean {
    if (this.options.excludeKeywords.length === 0) {
      return false;
    }

    const keywords = item.package.keywords || [];
    return this.options.excludeKeywords.some(exclude =>
      keywords.includes(exclude),
    );
  }

  /**
   * Get the display name for requirement attribution
   */
  private getOwnerName(item: DiscoveredItem): string {
    if (item.type === 'module' && item.parentComponent) {
      // For modules, show "component/module" format
      const componentShort = this.shortenName(item.parentComponent);
      const moduleShort = this.shortenName(item.name);
      return `${componentShort}/${moduleShort}`;
    }
    return this.shortenName(item.name);
  }

  /**
   * Shorten a package name for display
   */
  private shortenName(name: string): string {
    // Remove @scope/ prefix
    if (name.startsWith('@')) {
      const parts = name.split('/');
      return parts[1] || name;
    }
    return name;
  }

  /**
   * Process simple npm-style engines from root level
   */
  private processSimpleEngines(
    parsed: ParsedDoctorRequirements,
    ownerName: string,
    requirements: Map<string, AggregatedRequirement>,
  ): void {
    for (const [name, version] of Object.entries(parsed.engines)) {
      const key = `engine:${name}`;
      const existing = requirements.get(key);

      if (existing) {
        // Merge: add owner and resolve version conflict
        existing.requiredBy.push(ownerName);
        if (existing.version && version) {
          existing.version = this.mergeVersions(existing.version, version);
        }
      } else {
        // New requirement
        requirements.set(key, {
          type: 'engine',
          name,
          version,
          versionCmd: this.getDefaultVersionCmd(name),
          optional: false,
          fix: parsed.fixes[name],
          requiredBy: [ownerName],
        });
      }
    }
  }

  /**
   * Process extended engines from thonnas.doctor.engines
   */
  private processExtendedEngines(
    parsed: ParsedDoctorRequirements,
    ownerName: string,
    requirements: Map<string, AggregatedRequirement>,
  ): void {
    for (const [name, req] of Object.entries(parsed.extendedEngines)) {
      // Skip if platform doesn't match
      if (!matchesPlatform(req.platform, this.options.platform)) {
        continue;
      }

      const key = `engine:${name}`;
      const existing = requirements.get(key);

      if (existing) {
        // Merge: add owner and resolve version conflict
        existing.requiredBy.push(ownerName);
        if (existing.version && req.version) {
          existing.version = this.mergeVersions(existing.version, req.version);
        }
        // Keep more specific versionCmd if provided
        if (req.versionCmd && !existing.versionCmd?.includes('--version')) {
          existing.versionCmd = req.versionCmd;
        }
        // Keep first fix message
        if (!existing.fix && req.fix) {
          existing.fix = req.fix;
        }
      } else {
        // New requirement
        requirements.set(key, {
          type: 'engine',
          name,
          version: req.version,
          versionCmd: req.versionCmd || this.getDefaultVersionCmd(name),
          platform: req.platform,
          optional: false,
          fix: req.fix || parsed.fixes[name],
          requiredBy: [ownerName],
        });
      }
    }
  }

  /**
   * Process services from thonnas.doctor.services
   */
  private processServices(
    parsed: ParsedDoctorRequirements,
    ownerName: string,
    requirements: Map<string, AggregatedRequirement>,
  ): void {
    for (const [name, req] of Object.entries(parsed.services)) {
      // Skip if platform doesn't match
      if (!matchesPlatform(req.platform, this.options.platform)) {
        continue;
      }

      const key = `service:${name}`;
      const existing = requirements.get(key);

      if (existing) {
        // Merge: add owner
        existing.requiredBy.push(ownerName);
        // If any source makes it required (not optional), it's required
        if (!req.optional) {
          existing.optional = false;
        }
        // Keep first fix message
        if (!existing.fix && req.fix) {
          existing.fix = req.fix;
        }
      } else {
        // New requirement
        requirements.set(key, {
          type: 'service',
          name,
          checkCmd: req.check,
          platform: req.platform,
          optional: req.optional || false,
          fix: req.fix || parsed.fixes[name],
          requiredBy: [ownerName],
        });
      }
    }
  }

  /**
   * Process env vars from thonnas.doctor.env
   */
  private processEnv(
    parsed: ParsedDoctorRequirements,
    ownerName: string,
    requirements: Map<string, AggregatedRequirement>,
  ): void {
    for (const [name, req] of Object.entries(parsed.env)) {
      // Skip if platform doesn't match
      if (!matchesPlatform(req.platform, this.options.platform)) {
        continue;
      }

      const key = `env:${name}`;
      const existing = requirements.get(key);

      if (existing) {
        // Merge: add owner
        existing.requiredBy.push(ownerName);
        // If any source specifies a value, use it
        if (!existing.expectedValue && req.value) {
          existing.expectedValue = req.value;
        }
        // Keep first fix message
        if (!existing.fix && req.fix) {
          existing.fix = req.fix;
        }
        // If any source makes it required (not optional), it's required
        if (req.optional === false) {
          existing.optional = false;
        }
      } else {
        // New requirement
        requirements.set(key, {
          type: 'env',
          name,
          expectedValue: req.value,
          platform: req.platform,
          optional: req.optional ?? false,
          fix: req.fix || parsed.fixes[name],
          requiredBy: [ownerName],
        });
      }
    }
  }

  /**
   * Merge two version requirements, keeping the highest minimum version
   * 
   * For MVP, only supports >= format. The highest version wins.
   */
  private mergeVersions(a: string, b: string): string {
    return getHigherVersion(a, b);
  }

  /**
   * Get the default version command for an engine
   */
  private getDefaultVersionCmd(engine: string): string {
    // Common version command patterns
    const specialCases: Record<string, string> = {
      node: 'node --version',
      npm: 'npm --version',
      yarn: 'yarn --version',
      pnpm: 'pnpm --version',
      docker: 'docker --version',
      'docker-compose': 'docker-compose --version',
      git: 'git --version',
      python: 'python --version',
      python3: 'python3 --version',
      go: 'go version',
      rust: 'rustc --version',
      java: 'java -version',
      flutter: 'flutter --version',
      xcode: 'xcodebuild -version',
      'android-sdk': 'sdkmanager --version',
    };

    return specialCases[engine] || `${engine} --version`;
  }
}

