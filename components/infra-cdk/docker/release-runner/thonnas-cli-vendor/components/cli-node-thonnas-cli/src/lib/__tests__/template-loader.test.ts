/**
 * Unit tests for TemplateLoader
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { TemplateLoader, Template } from '../template-loader';

// mkdtemp requires a path prefix that includes a directory (works in sandbox if under workspace)
const tempPrefix = () => path.join(os.tmpdir(), 'template-loader-test-');

describe('TemplateLoader', () => {
  describe('loadTemplate', () => {
    it('should load built-in default template', async () => {
      const template = await TemplateLoader.loadTemplate('default');
      
      expect(template).toBeDefined();
      expect(template.name).toBe('{{PROJECT_NAME}}');
      expect(template.version).toBe('1.0.0');
      expect(template.thonnas).toBeDefined();
      expect(template.dependencies).toBeDefined();
      expect(typeof template.dependencies).toBe('object');
      expect(template.dependencies!['@thonnas/arch-thonnas']).toBe('^0.3.0-beta.27');
      expect(template.dependencies!['@thonnas/sdlc-thonnas']).toBe('^0.2.0-beta.3');
    });

    it('should load built-in minimal template', async () => {
      const template = await TemplateLoader.loadTemplate('minimal');
      
      expect(template).toBeDefined();
      expect(template.name).toBe('{{PROJECT_NAME}}');
      expect(template.version).toBe('1.0.0');
      expect(template.dependencies).toBeDefined();
      expect(Object.keys(template.dependencies!).length).toBe(0); // Minimal template has no dependencies
    });

    it('should load built-in fullstack template', async () => {
      const template = await TemplateLoader.loadTemplate('fullstack');
      
      expect(template).toBeDefined();
      expect(Object.keys(template.dependencies!).length).toBeGreaterThan(5);
      expect(template.dependencies!['@thonnas/api-nest']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/web-angular']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/mobile-flutter']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/dbt-mongo']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/tm-user']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/tm-metrics-signoz']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/dbt-postgres']).toBeUndefined();
    });

    it('should load built-in fullstack-web template without mobile-flutter', async () => {
      const template = await TemplateLoader.loadTemplate('fullstack-web');

      expect(template).toBeDefined();
      expect(template.dependencies!['@thonnas/api-nest']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/web-angular']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/dbt-mongo']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/tm-user']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/tm-metrics-signoz']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/mobile-flutter']).toBeUndefined();
      expect(template.dependencies!['@thonnas/dbt-postgres']).toBeUndefined();
    });

    it('should load built-in api-only template', async () => {
      const template = await TemplateLoader.loadTemplate('api-only');
      
      expect(template).toBeDefined();
      expect(template.dependencies!['@thonnas/api-nest']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/dbt-mongo']).toBe('^0.1.0');
      expect(template.dependencies!['@thonnas/web-angular']).toBeUndefined();
      expect(template.dependencies!['@thonnas/mobile-flutter']).toBeUndefined();
    });

    it('should load custom template from file path', async () => {
      // Create temp custom template file
      const tempDir = await fs.mkdtemp(tempPrefix());
      const customPath = path.join(tempDir, 'custom.json');
      
      const customTemplate = {
        name: 'custom-project',
        version: '2.0.0',
        dependencies: {
          '@custom/pkg': '1.0.0'
        },
        thonnas: {}
      };
      
      await fs.writeJson(customPath, customTemplate);
      
      try {
        const template = await TemplateLoader.loadTemplate(customPath);
        
        expect(template).toBeDefined();
        expect(template.name).toBe('custom-project');
        expect(template.version).toBe('2.0.0');
        expect(template.dependencies!['@custom/pkg']).toBe('1.0.0');
      } finally {
        await fs.remove(tempDir);
      }
    });

    it('should throw error for non-existent template', async () => {
      await expect(TemplateLoader.loadTemplate('nonexistent'))
        .rejects.toThrow('Template not found');
    });

    it('should throw error for invalid template file (malformed JSON)', async () => {
      const tempDir = await fs.mkdtemp(tempPrefix());
      const invalidPath = path.join(tempDir, 'invalid.json');
      
      await fs.writeFile(invalidPath, '{ invalid json }');
      
      try {
        await expect(TemplateLoader.loadTemplate(invalidPath))
          .rejects.toThrow('Invalid JSON in template file');
      } finally {
        await fs.remove(tempDir);
      }
    });

    it('should throw error for template missing required fields', async () => {
      const tempDir = await fs.mkdtemp(tempPrefix());
      const invalidPath = path.join(tempDir, 'invalid.json');
      
      const invalidTemplate = {
        name: 'test',
        // missing version and thonnas
      };
      
      await fs.writeJson(invalidPath, invalidTemplate);
      
      try {
        await expect(TemplateLoader.loadTemplate(invalidPath))
          .rejects.toThrow('Template must have a "version" field');
      } finally {
        await fs.remove(tempDir);
      }
    });
  });

  describe('parseTemplate', () => {
    it('should replace {{PROJECT_NAME}} variable', () => {
      const content = JSON.stringify({
        name: '{{PROJECT_NAME}}',
        version: '1.0.0',
        dependencies: {},
        thonnas: {}
      });
      
      const result = TemplateLoader.parseTemplate(content, { PROJECT_NAME: 'my-app' });
      
      expect(result.name).toBe('my-app');
      expect(result.version).toBe('1.0.0');
    });

    it('should handle multiple variables', () => {
      const content = JSON.stringify({
        name: '{{PROJECT_NAME}}',
        version: '{{VERSION}}',
        dependencies: {},
        thonnas: {}
      });
      
      const result = TemplateLoader.parseTemplate(content, {
        PROJECT_NAME: 'test-project',
        VERSION: '2.5.0'
      });
      
      expect(result.name).toBe('test-project');
      expect(result.version).toBe('2.5.0');
    });

    it('should handle templates with no variables', () => {
      const content = JSON.stringify({
        name: 'static-name',
        version: '1.0.0',
        dependencies: {},
        thonnas: {}
      });
      
      const result = TemplateLoader.parseTemplate(content, {});
      
      expect(result.name).toBe('static-name');
    });

    it('should throw error for invalid JSON after replacement', () => {
      const content = '{ "name": "{{PROJECT_NAME}}",';  // Malformed JSON
      
      expect(() => TemplateLoader.parseTemplate(content, { PROJECT_NAME: 'test' }))
        .toThrow('Failed to parse template');
    });
  });

  describe('validateTemplate', () => {
    it('should pass validation for valid template', () => {
      const template: Template = {
        name: 'test',
        version: '1.0.0',
        dependencies: {},
        thonnas: {}
      };
      
      expect(() => TemplateLoader.validateTemplate(template)).not.toThrow();
    });

    it('should pass validation for template with valid dependencies', () => {
      const template: Template = {
        name: 'test',
        version: '1.0.0',
        dependencies: {
          '@thonnas/api-nest': '^1.0.0',
          '@thonnas/web-angular': '~2.5.3',
          '@thonnas/mobile-flutter': '1.2.3'
        },
        thonnas: {}
      };
      
      expect(() => TemplateLoader.validateTemplate(template)).not.toThrow();
    });

    it('should throw error for missing name', () => {
      const template: any = {
        version: '1.0.0',
        dependencies: {},
        thonnas: {}
      };
      
      expect(() => TemplateLoader.validateTemplate(template))
        .toThrow('Template must have a "name" field');
    });

    it('should throw error for missing version', () => {
      const template: any = {
        name: 'test',
        dependencies: {},
        thonnas: {}
      };
      
      expect(() => TemplateLoader.validateTemplate(template))
        .toThrow('Template must have a "version" field');
    });

    it('should throw error for missing thonnas section', () => {
      const template: any = {
        name: 'test',
        version: '1.0.0',
        dependencies: {}
      };
      
      expect(() => TemplateLoader.validateTemplate(template))
        .toThrow('Template must have a "thonnas" section');
    });

    it('should pass validation for template with no dependencies field', () => {
      const template: any = {
        name: 'test',
        version: '1.0.0',
        thonnas: {}
      };
      
      // Dependencies are optional in the new structure
      expect(() => TemplateLoader.validateTemplate(template)).not.toThrow();
    });

    it('should throw error for invalid version format', () => {
      const template: Template = {
        name: 'test',
        version: '1.0.0',
        dependencies: {
          '@thonnas/api-nest': 'invalid-version'
        },
        thonnas: {}
      };
      
      expect(() => TemplateLoader.validateTemplate(template))
        .toThrow('Invalid version format');
    });

    it('should throw error for dependency with invalid version string type', () => {
      const template: any = {
        name: 'test',
        version: '1.0.0',
        dependencies: {
          '@thonnas/api-nest': 123 // Not a string
        },
        thonnas: {}
      };
      
      expect(() => TemplateLoader.validateTemplate(template))
        .toThrow('Invalid dependency version');
    });

    it('should accept dependencies with prerelease versions', () => {
      const template: Template = {
        name: 'test',
        version: '1.0.0',
        dependencies: {
          '@thonnas/api-nest': '1.0.0-alpha.1',
          '@thonnas/web-angular': '2.0.0-beta.2'
        },
        thonnas: {}
      };
      
      expect(() => TemplateLoader.validateTemplate(template)).not.toThrow();
    });
  });

  describe('getBuiltInTemplates', () => {
    it('should return list of built-in templates', () => {
      const templates = TemplateLoader.getBuiltInTemplates();
      
      expect(Array.isArray(templates)).toBe(true);
      expect(templates).toContain('default');
      expect(templates).toContain('minimal');
      expect(templates).toContain('fullstack');
      expect(templates).toContain('fullstack-web');
      expect(templates).toContain('api-only');
      expect(templates.length).toBe(5);
    });

    it('should return a copy of the array (not reference)', () => {
      const templates1 = TemplateLoader.getBuiltInTemplates();
      const templates2 = TemplateLoader.getBuiltInTemplates();
      
      expect(templates1).not.toBe(templates2); // Different array instances
      expect(templates1).toEqual(templates2); // Same content
    });
  });

  describe('isBuiltInTemplate', () => {
    it('should return true for built-in templates', () => {
      expect(TemplateLoader.isBuiltInTemplate('default')).toBe(true);
      expect(TemplateLoader.isBuiltInTemplate('minimal')).toBe(true);
      expect(TemplateLoader.isBuiltInTemplate('fullstack')).toBe(true);
      expect(TemplateLoader.isBuiltInTemplate('fullstack-web')).toBe(true);
      expect(TemplateLoader.isBuiltInTemplate('api-only')).toBe(true);
    });

    it('should return false for non-built-in templates', () => {
      expect(TemplateLoader.isBuiltInTemplate('custom')).toBe(false);
      expect(TemplateLoader.isBuiltInTemplate('/path/to/custom.json')).toBe(false);
      expect(TemplateLoader.isBuiltInTemplate('nonexistent')).toBe(false);
    });
  });
});


