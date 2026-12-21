/**
 * External Reference Finder
 * 
 * Finds files outside component directory that reference the component.
 * Helps identify files that should be included in component package
 * (e.g., docker-compose.yml, root configuration files).
 * 
 * Uses annotation convention: @component-include-{component-name}
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { glob } from 'glob';
import { Logger } from './logger';

export interface ExternalReference {
  file: string;
  lineNumber: number;
  line: string;
  annotated: boolean; // Whether reference has @component-include annotation
}

export interface ExternalReferenceScanResult {
  found: ExternalReference[];
  suggested: string[]; // Files user should consider adding
  missing: string[]; // Files referenced but not in user's list
}

export class ExternalReferenceFinder {
  private readonly searchPatterns = [
    '**/*.yml',
    '**/*.yaml',
    '**/*.json',
    '**/*.ts',
    '**/*.js',
    '**/*.md'
  ];

  private readonly excludePatterns = [
    '**/node_modules/**',
    '**/dist/**',
    '**/.git/**',
    '**/build/**',
    '**/.thonnas/**'
  ];

  /**
   * Find all files outside component directory that reference the component
   */
  async findReferences(
    componentPath: string,
    componentName: string,
    rootPath: string
  ): Promise<ExternalReferenceScanResult> {
    Logger.debug(`Searching for external references to component: ${componentName}`);
    Logger.debug(`  Component path: ${componentPath}`);
    Logger.debug(`  Search root: ${rootPath}`);

    const found: ExternalReference[] = [];
    const suggested: string[] = [];

    // @intent Search for files containing component name
    const files = await this.findFilesToSearch(rootPath, componentPath);
    
    for (const file of files) {
      const refs = await this.scanFileForComponent(file, componentName, componentPath);
      found.push(...refs);
    }

    // @intent Group by file and suggest which files to include
    const fileMap = new Map<string, ExternalReference[]>();
    for (const ref of found) {
      if (!fileMap.has(ref.file)) {
        fileMap.set(ref.file, []);
      }
      fileMap.get(ref.file)!.push(ref);
    }

    // Suggest files that have multiple references or are annotated
    for (const [file, refs] of fileMap.entries()) {
      const hasAnnotation = refs.some(r => r.annotated);
      const multipleRefs = refs.length > 1;

      if (hasAnnotation || multipleRefs) {
        suggested.push(file);
      }
    }

    Logger.info(`Found ${found.length} external references in ${fileMap.size} files`);
    Logger.info(`Suggested ${suggested.length} files to include in package`);

    return {
      found,
      suggested,
      missing: [] // Will be populated later when comparing with user's list
    };
  }

  /**
   * Validate user's external file list against found references
   */
  validateExternalFiles(
    userProvidedFiles: string[],
    scanResult: ExternalReferenceScanResult
  ): { valid: boolean; missing: string[]; unnecessary: string[] } {
    const missing: string[] = [];
    const unnecessary: string[] = [];

    // @intent Check if user included all suggested files
    for (const suggested of scanResult.suggested) {
      if (!userProvidedFiles.includes(suggested)) {
        missing.push(suggested);
      }
    }

    // @intent Check if user included files with no references (might be unnecessary)
    const allReferencedFiles = new Set(scanResult.found.map(r => r.file));
    for (const userFile of userProvidedFiles) {
      if (!allReferencedFiles.has(userFile)) {
        unnecessary.push(userFile);
      }
    }

    return {
      valid: missing.length === 0,
      missing,
      unnecessary
    };
  }

  /**
   * Find all files to search (excluding component directory itself)
   */
  private async findFilesToSearch(rootPath: string, componentPath: string): Promise<string[]> {
    const files: string[] = [];

    for (const pattern of this.searchPatterns) {
      const matches = await glob(pattern, {
        cwd: rootPath,
        absolute: true,
        ignore: this.excludePatterns,
        nodir: true
      });

      // @intent Exclude files inside component directory
      const external = matches.filter((file: string) => {
        const rel = path.relative(componentPath, file);
        return rel.startsWith('..'); // Outside component directory
      });

      files.push(...external);
    }

    // Remove duplicates
    return Array.from(new Set(files));
  }

  /**
   * Scan a file for references to component
   */
  private async scanFileForComponent(
    filePath: string,
    componentName: string,
    componentPath: string
  ): Promise<ExternalReference[]> {
    const references: ExternalReference[] = [];

    try {
      const content = await fs.readFile(filePath, 'utf8');
      const lines = content.split('\n');

      // @intent Search for component name and path references
      const searchTerms = [
        componentName,
        componentPath,
        path.basename(componentPath)
      ];

      lines.forEach((line, index) => {
        for (const term of searchTerms) {
          if (line.includes(term)) {
            // Check if line has @component-include annotation
            const annotated = this.hasComponentIncludeAnnotation(line, componentName);

            references.push({
              file: filePath,
              lineNumber: index + 1,
              line: line.trim(),
              annotated
            });
            break; // Only add once per line
          }
        }
      });
    } catch (error) {
      Logger.warn(`Failed to scan file ${filePath}: ${(error as Error).message}`);
    }

    return references;
  }

  /**
   * Check if line has @component-include annotation
   */
  private hasComponentIncludeAnnotation(line: string, componentName: string): boolean {
    // @intent Check for annotation: @component-include-{component-name}
    const pattern = new RegExp(`@component-include-${componentName.replace(/[^a-zA-Z0-9-]/g, '-')}`);
    return pattern.test(line);
  }

  /**
   * Add component include annotation to a file
   */
  static createAnnotation(componentName: string): string {
    // @intent Generate annotation comment
    const cleanName = componentName.replace(/[^a-zA-Z0-9-]/g, '-');
    return `@component-include-${cleanName}`;
  }

  /**
   * Suggest which files should have annotations added
   */
  suggestAnnotations(references: ExternalReference[]): Map<string, number[]> {
    // @intent Group unannotated references by file
    const suggestions = new Map<string, number[]>();

    for (const ref of references) {
      if (!ref.annotated) {
        if (!suggestions.has(ref.file)) {
          suggestions.set(ref.file, []);
        }
        suggestions.get(ref.file)!.push(ref.lineNumber);
      }
    }

    return suggestions;
  }
}


