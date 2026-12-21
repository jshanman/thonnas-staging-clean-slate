/**
 * Template Loader - Load and parse thonnas-package.json templates
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';

// @intent Detect Node.js SEA so built-in templates can be loaded from bundled assets
function isSea(): boolean {
  try {
    return require('node:sea').isSea();
  } catch {
    return false;
  }
}

/**
 * Template structure for thonnas-package.json initialization
 */
export interface Template {
  name: string;
  version: string;
  description?: string;
  type?: string;
  dependencies?: Record<string, string>; // Thonnas dependencies
  'dependencies-one-of'?: Record<string, string[]>; // Optional one-of dependencies
  thonnas: {
    package_type?: string;
    root_domain?: string;
    // Other Thonnas-specific metadata
  };
  keywords?: string[];
  license?: string;
}

/**
 * TemplateLoader class for loading and parsing thonnas-package.json templates
 */
export class TemplateLoader {
  private static BUILT_IN_TEMPLATES = ['default', 'minimal', 'fullstack', 'fullstack-web', 'api-only'];
  private static TEMPLATES_DIR = path.join(__dirname, '../../templates');

  /**
   * Load a template by name (built-in) or path (custom)
   * @param nameOrPath Template name (e.g., "default") or file path
   * @returns Parsed template object
   */
  static async loadTemplate(nameOrPath: string): Promise<Template> {
    // Built-in template: load from SEA assets when running as single executable, else from templates dir
    if (this.BUILT_IN_TEMPLATES.includes(nameOrPath)) {
      Logger.verbose(`Loading built-in template: ${nameOrPath}`);
      if (isSea()) {
        try {
          const sea = require('node:sea');
          const assetName = `${nameOrPath}.json`;
          const content = sea.getAsset(assetName, 'utf8') as string;
          const template = JSON.parse(content);
          this.validateTemplate(template);
          return template;
        } catch (err) {
          throw new Error(
            `Template not found: ${nameOrPath}. ` +
              `Available built-in templates: ${this.BUILT_IN_TEMPLATES.join(', ')}. ${(err as Error).message}`
          );
        }
      }
      const templatePath = path.join(this.TEMPLATES_DIR, `${nameOrPath}.json`);
      if (!(await fs.pathExists(templatePath))) {
        throw new Error(
          `Template not found: ${nameOrPath}. ` +
            `Available built-in templates: ${this.BUILT_IN_TEMPLATES.join(', ')}`
        );
      }
      try {
        const content = await fs.readFile(templatePath, 'utf-8');
        const template = JSON.parse(content);
        this.validateTemplate(template);
        return template;
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new Error(`Invalid JSON in template file: ${templatePath}. ${error.message}`);
        }
        throw error;
      }
    }

    // Custom file path
    const templatePath = path.resolve(nameOrPath);
    Logger.verbose(`Loading custom template from: ${templatePath}`);
    if (!(await fs.pathExists(templatePath))) {
      throw new Error(
        `Template not found: ${nameOrPath}. ` +
          `Available built-in templates: ${this.BUILT_IN_TEMPLATES.join(', ')}`
      );
    }
    try {
      const content = await fs.readFile(templatePath, 'utf-8');
      const template = JSON.parse(content);
      this.validateTemplate(template);
      return template;
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error(`Invalid JSON in template file: ${templatePath}. ${error.message}`);
      }
      throw error;
    }
  }

  /**
   * Parse template and replace variables
   * @param content Template content string (JSON)
   * @param variables Variables to replace (e.g., { PROJECT_NAME: "my-app" })
   * @returns Parsed template with variables replaced
   */
  static parseTemplate(content: string, variables: Record<string, string>): Template {
    let parsedContent = content;

    // Replace all {{VARIABLE}} placeholders with actual values
    for (const [key, value] of Object.entries(variables)) {
      const placeholder = `{{${key}}}`;
      parsedContent = parsedContent.replace(new RegExp(placeholder, 'g'), value);
    }

    try {
      const template = JSON.parse(parsedContent);
      this.validateTemplate(template);
      return template;
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error(`Failed to parse template after variable replacement: ${error.message}`);
      }
      throw error;
    }
  }

  /**
   * Validate template structure
   * @param template Template object to validate
   * @throws Error if template is invalid
   */
  static validateTemplate(template: any): void {
    // Check required fields
    if (!template.name || typeof template.name !== 'string') {
      throw new Error('Template must have a "name" field (string)');
    }

    if (!template.version || typeof template.version !== 'string') {
      throw new Error('Template must have a "version" field (string)');
    }

    if (!template.thonnas || typeof template.thonnas !== 'object') {
      throw new Error('Template must have a "thonnas" section (object)');
    }

    // Check dependencies (optional, but must be an object if present)
    if (template.dependencies && typeof template.dependencies !== 'object') {
      throw new Error('Template "dependencies" field must be an object');
    }

    // Validate dependency format (key-value pairs)
    if (template.dependencies) {
      const validVersionPattern = /^[\^~]?[\d.]+(-[\w.]+)?$/;
      for (const [name, version] of Object.entries(template.dependencies)) {
        if (typeof version !== 'string') {
          throw new Error(`Invalid dependency version for "${name}": must be a string`);
        }

        if (!validVersionPattern.test(version)) {
          throw new Error(
            `Invalid version format for "${name}": "${version}". ` +
              `Expected format: ^1.0.0, ~2.3.4, or 1.2.3`
          );
        }
      }
    }

    // Check dependencies-one-of (optional, but must be an object if present)
    if (template['dependencies-one-of'] && typeof template['dependencies-one-of'] !== 'object') {
      throw new Error('Template "dependencies-one-of" field must be an object');
    }

    Logger.verbose('Template validation passed');
  }

  /**
   * Get list of built-in templates
   * @returns Array of template names
   */
  static getBuiltInTemplates(): string[] {
    return [...this.BUILT_IN_TEMPLATES];
  }

  /**
   * Check if a template name is built-in
   * @param name Template name to check
   * @returns True if template is built-in
   */
  static isBuiltInTemplate(name: string): boolean {
    return this.BUILT_IN_TEMPLATES.includes(name);
  }
}


