/**
 * Package Parser Service
 * 
 * Parses doctor-relevant fields from thonnas-package.json files.
 */

import {
  ThonnasPackage,
  ParsedDoctorRequirements,
  ExtendedEngineRequirement,
  ServiceRequirement,
  EnvRequirement,
} from '../types';

export class PackageParser {
  /**
   * Parse doctor-relevant fields from a thonnas-package.json
   */
  parse(pkg: ThonnasPackage): ParsedDoctorRequirements {
    return {
      engines: pkg.engines || {},
      extendedEngines: this.parseExtendedEngines(pkg),
      services: this.parseServices(pkg),
      env: this.parseEnv(pkg),
      fixes: this.parseFixes(pkg),
      keywords: pkg.keywords || [],
    };
  }

  private parseExtendedEngines(
    pkg: ThonnasPackage,
  ): Record<string, ExtendedEngineRequirement> {
    const doctorEngines = pkg.thonnas?.doctor?.engines;
    if (!doctorEngines) {
      return {};
    }

    // Validate and normalize extended engine requirements
    const result: Record<string, ExtendedEngineRequirement> = {};
    for (const [name, req] of Object.entries(doctorEngines)) {
      if (typeof req === 'object' && req.version) {
        result[name] = {
          version: req.version,
          platform: req.platform,
          versionCmd: req.versionCmd,
          fix: req.fix,
        };
      }
    }
    return result;
  }

  private parseServices(
    pkg: ThonnasPackage,
  ): Record<string, ServiceRequirement> {
    const doctorServices = pkg.thonnas?.doctor?.services;
    if (!doctorServices) {
      return {};
    }

    // Validate and normalize service requirements
    const result: Record<string, ServiceRequirement> = {};
    for (const [name, req] of Object.entries(doctorServices)) {
      if (typeof req === 'object' && req.check) {
        result[name] = {
          check: req.check,
          platform: req.platform,
          optional: req.optional,
          fix: req.fix,
        };
      }
    }
    return result;
  }

  private parseEnv(pkg: ThonnasPackage): Record<string, EnvRequirement> {
    const doctorEnv = pkg.thonnas?.doctor?.env;
    if (!doctorEnv) {
      return {};
    }

    // Validate and normalize env requirements
    const result: Record<string, EnvRequirement> = {};
    for (const [name, req] of Object.entries(doctorEnv)) {
      if (typeof req === 'object') {
        result[name] = {
          platform: req.platform,
          value: req.value,
          description: req.description,
          optional: req.optional,
          fix: req.fix,
        };
      }
    }
    return result;
  }

  private parseFixes(pkg: ThonnasPackage): Record<string, string> {
    const doctorFixes = pkg.thonnas?.doctor?.fixes;
    if (!doctorFixes) {
      return {};
    }

    // Validate fixes are strings
    const result: Record<string, string> = {};
    for (const [name, fix] of Object.entries(doctorFixes)) {
      if (typeof fix === 'string') {
        result[name] = fix;
      }
    }
    return result;
  }
}

