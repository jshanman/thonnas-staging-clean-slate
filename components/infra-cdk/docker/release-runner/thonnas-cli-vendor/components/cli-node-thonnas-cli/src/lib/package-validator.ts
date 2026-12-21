/**
 * Package Validator
 * 
 * Extensible validation system for component packages.
 * Validates that components have required files and structure
 * before package creation.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
}

export interface ValidationError {
  rule: string;
  message: string;
  file?: string;
}

export interface ValidationWarning {
  rule: string;
  message: string;
  file?: string;
}

export interface ValidationRule {
  name: string;
  description: string;
  validate: (componentPath: string) => Promise<ValidationResult>;
}

export class PackageValidator {
  private rules: ValidationRule[] = [];

  constructor() {
    // @intent Register default validation rules
    this.registerDefaultRules();
  }

  /**
   * Register a validation rule
   */
  registerRule(rule: ValidationRule): void {
    this.rules.push(rule);
    Logger.verbose(`Registered validation rule: ${rule.name}`);
  }

  /**
   * Validate component package
   */
  async validate(componentPath: string): Promise<ValidationResult> {
    Logger.debug(`Validating component package: ${componentPath}`);

    const errors: ValidationError[] = [];
    const warnings: ValidationWarning[] = [];

    // @intent Run all validation rules
    for (const rule of this.rules) {
      Logger.debug(`Running validation rule: ${rule.name}`);
      
      try {
        const result = await rule.validate(componentPath);
        errors.push(...result.errors);
        warnings.push(...result.warnings);
      } catch (error) {
        errors.push({
          rule: rule.name,
          message: `Validation rule failed: ${(error as Error).message}`
        });
      }
    }

    const valid = errors.length === 0;

    if (!valid) {
      Logger.warn(`Validation failed with ${errors.length} errors`);
    } else if (warnings.length > 0) {
      Logger.info(`Validation passed with ${warnings.length} warnings`);
    } else {
      Logger.debug('Validation passed');
    }

    return { valid, errors, warnings };
  }

  /**
   * Register all default validation rules
   */
  private registerDefaultRules(): void {
    // Rule 1: thonnas-package.json must exist
    this.registerRule({
      name: 'thonnas-package-json',
      description: 'Component must have thonnas-package.json file',
      validate: async (componentPath: string) => {
        const filePath = path.join(componentPath, 'thonnas-package.json');
        const exists = await fs.pathExists(filePath);

        if (!exists) {
          return {
            valid: false,
            errors: [{
              rule: 'thonnas-package-json',
              message: 'Missing required file: thonnas-package.json',
              file: filePath
            }],
            warnings: []
          };
        }

        // @intent Validate thonnas-package.json structure
        try {
          const content = await fs.readJSON(filePath);
          const errors: ValidationError[] = [];

          if (!content.name) {
            errors.push({
              rule: 'thonnas-package-json',
              message: 'thonnas-package.json missing required field: name',
              file: filePath
            });
          }

          if (!content.version) {
            errors.push({
              rule: 'thonnas-package-json',
              message: 'thonnas-package.json missing required field: version',
              file: filePath
            });
          }

          return { valid: errors.length === 0, errors, warnings: [] };
        } catch (error) {
          return {
            valid: false,
            errors: [{
              rule: 'thonnas-package-json',
              message: `Invalid JSON in thonnas-package.json: ${(error as Error).message}`,
              file: filePath
            }],
            warnings: []
          };
        }
      }
    });

    // Rule 2: README.md must exist with required sections
    this.registerRule({
      name: 'readme',
      description: 'Component must have README.md with required sections',
      validate: async (componentPath: string) => {
        const filePath = path.join(componentPath, 'README.md');
        const exists = await fs.pathExists(filePath);

        const errors: ValidationError[] = [];
        const warnings: ValidationWarning[] = [];

        if (!exists) {
          errors.push({
            rule: 'readme',
            message: 'Missing required file: README.md',
            file: filePath
          });
          return { valid: false, errors, warnings };
        }

        // @intent Check for required sections
        const content = await fs.readFile(filePath, 'utf8');
        const requiredSections = ['Install', 'Usage', 'Testing'];
        const optionalSections = ['Changelog', 'Upgrade Guide'];

        for (const section of requiredSections) {
          const regex = new RegExp(`##?\\s+${section}`, 'i');
          if (!regex.test(content)) {
            errors.push({
              rule: 'readme',
              message: `README.md missing required section: ${section}`,
              file: filePath
            });
          }
        }

        for (const section of optionalSections) {
          const regex = new RegExp(`##?\\s+${section}`, 'i');
          if (!regex.test(content)) {
            warnings.push({
              rule: 'readme',
              message: `README.md missing recommended section: ${section}`,
              file: filePath
            });
          }
        }

        return { valid: errors.length === 0, errors, warnings };
      }
    });

    // Rule 3: .rulesync rules must exist
    this.registerRule({
      name: 'rulesync',
      description: 'Component must have .rulesync/rules/ directory with rules',
      validate: async (componentPath: string) => {
        const rulesyncPath = path.join(componentPath, '.rulesync', 'rules');
        const exists = await fs.pathExists(rulesyncPath);

        const errors: ValidationError[] = [];
        const warnings: ValidationWarning[] = [];

        if (!exists) {
          warnings.push({
            rule: 'rulesync',
            message: 'Missing recommended directory: .rulesync/rules/ (AI context)',
            file: rulesyncPath
          });
          return { valid: true, errors, warnings };
        }

        // @intent Check if rules directory has at least one .md file
        const files = await fs.readdir(rulesyncPath);
        const ruleFiles = files.filter(f => f.endsWith('.md'));

        if (ruleFiles.length === 0) {
          warnings.push({
            rule: 'rulesync',
            message: '.rulesync/rules/ directory is empty (should contain AI rules)',
            file: rulesyncPath
          });
        }

        return { valid: true, errors, warnings };
      }
    });

    // Rule 4: .gitignore must exist
    this.registerRule({
      name: 'gitignore',
      description: 'Component must have .gitignore file',
      validate: async (componentPath: string) => {
        const filePath = path.join(componentPath, '.gitignore');
        const exists = await fs.pathExists(filePath);

        const warnings: ValidationWarning[] = [];

        if (!exists) {
          warnings.push({
            rule: 'gitignore',
            message: 'Missing recommended file: .gitignore',
            file: filePath
          });
          return { valid: true, errors: [], warnings };
        }

        // @intent Check for common ignores
        const content = await fs.readFile(filePath, 'utf8');
        const recommendedIgnores = ['node_modules', 'dist', '.env'];

        for (const ignore of recommendedIgnores) {
          if (!content.includes(ignore)) {
            warnings.push({
              rule: 'gitignore',
              message: `.gitignore should include: ${ignore}`,
              file: filePath
            });
          }
        }

        return { valid: true, errors: [], warnings };
      }
    });

    // Rule 5: No uncommitted changes (for clean package creation)
    this.registerRule({
      name: 'git-clean',
      description: 'Component should have no uncommitted changes',
      validate: async (componentPath: string) => {
        const warnings: ValidationWarning[] = [];

        // @intent Check git status for uncommitted changes
        // This is a warning, not an error (user might want to package WIP)
        try {
          const { execSync } = require('child_process');
          const gitRoot = execSync('git rev-parse --show-toplevel', {
            cwd: componentPath,
            encoding: 'utf8'
          }).trim();

          const relPath = path.relative(gitRoot, componentPath);
          const status = execSync(`git status --porcelain -- ${relPath}`, {
            cwd: gitRoot,
            encoding: 'utf8'
          }).trim();

          if (status) {
            warnings.push({
              rule: 'git-clean',
              message: 'Component has uncommitted changes. Consider committing before packaging.',
              file: componentPath
            });
          }
        } catch (error) {
          // Not in a git repo or git not available - skip this check
          Logger.debug('Git check skipped: not in a git repository');
        }

        return { valid: true, errors: [], warnings };
      }
    });

    // Rule 6: Module wiring guide must exist and have valid format (only when component supports modules)
    this.registerRule({
      name: 'wiring-guide',
      description: 'Component must have a valid module wiring guide when it supports modules (module_path/wiring_file)',
      validate: async (componentPath: string) => {
        const errors: ValidationError[] = [];
        const warnings: ValidationWarning[] = [];

        // @intent Skip if component doesn't support modules (no wiring_file)
        const thonnasPkgPath = path.join(componentPath, 'thonnas-package.json');
        if (await fs.pathExists(thonnasPkgPath)) {
          const pkg = await fs.readJson(thonnasPkgPath);
          const thonnas = pkg.thonnas || {};
          if (!thonnas.wiring_file) {
            return { valid: true, errors: [], warnings: [] };
          }
        }

        // @intent Load and validate wiring guide using WiringGuideParser
        try {
          const { WiringGuideParser } = await import('./wiring-guide-parser');
          const { CLI_CONFIG } = await import('./config');

          // @intent Check if wiring guide exists in standard locations
          let guideFound = false;
          let guidePath = '';

          for (const relativePath of CLI_CONFIG.WIRING_GUIDE_PATHS) {
            const possiblePath = path.join(componentPath, relativePath);
            if (await fs.pathExists(possiblePath)) {
              guideFound = true;
              guidePath = possiblePath;
              break;
            }
          }

          if (!guideFound) {
            errors.push({
              rule: 'wiring-guide',
              message: `Missing required module wiring guide. Expected at one of: ${CLI_CONFIG.WIRING_GUIDE_PATHS.join(', ')}`,
              file: componentPath
            });
            return { valid: false, errors, warnings };
          }

          // @intent Parse wiring guide (single read); surface parser diagnostics without requiring --debug
          const componentKey = path.basename(componentPath);
          const raw = await fs.readFile(guidePath, 'utf8');
          const guide = WiringGuideParser.parse(raw, componentKey);

          if (!guide.hasGuide) {
            const reasons = WiringGuideParser.explainWhyNotParseable(raw);
            const message =
              reasons.length > 0
                ? reasons.join(' ')
                : 'Wiring guide could not be parsed into wiring/unwiring examples.';
            errors.push({
              rule: 'wiring-guide',
              message,
              file: guidePath
            });
            return { valid: false, errors, warnings };
          }

          // @intent Validate guide has required sections
          if (!guide.language || guide.language === 'unknown') {
            warnings.push({
              rule: 'wiring-guide',
              message: 'Wiring guide missing language metadata (Component Information section)',
              file: guidePath
            });
          }

          if (!guide.framework) {
            warnings.push({
              rule: 'wiring-guide',
              message: 'Wiring guide missing framework metadata (Component Information section)',
              file: guidePath
            });
          }

          // @intent Validate unwiring example structure (most critical for package creation)
          if (guide.unwiringExample) {
            const example = guide.unwiringExample;
            if (!example.inputCode || !example.outputCode) {
              errors.push({
                rule: 'wiring-guide',
                message: 'Unwiring example missing input or output code blocks',
                file: guidePath
              });
            }
            if (!example.symbols || example.symbols.length === 0) {
              warnings.push({
                rule: 'wiring-guide',
                message: 'Unwiring example should include symbols list for AI guidance',
                file: guidePath
              });
            }
          } else {
            warnings.push({
              rule: 'wiring-guide',
              message: 'Wiring guide missing Unwiring Examples section (required for module package creation)',
              file: guidePath
            });
          }

          // @intent Validate wiring example structure (important for module installation)
          if (guide.wiringExample) {
            const example = guide.wiringExample;
            if (!example.inputCode || !example.outputCode) {
              warnings.push({
                rule: 'wiring-guide',
                message: 'Wiring example missing input or output code blocks',
                file: guidePath
              });
            }
          }

          Logger.debug(`Wiring guide validation passed for ${componentKey}`);
          return { valid: errors.length === 0, errors, warnings };

        } catch (error) {
          errors.push({
            rule: 'wiring-guide',
            message: `Failed to validate wiring guide: ${(error as Error).message}`,
            file: componentPath
          });
          return { valid: false, errors, warnings };
        }
      }
    });
  }
}


