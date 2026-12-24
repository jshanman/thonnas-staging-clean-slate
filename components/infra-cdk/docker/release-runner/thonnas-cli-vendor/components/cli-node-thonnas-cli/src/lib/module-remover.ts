/**
 * AI-Powered Module Remover
 * 
 * Intelligently removes ONLY tm- prefixed module references from component wiring files
 * using AI to understand code structure and syntax across all languages.
 * 
 * **Supported Languages:**
 * - TypeScript/JavaScript (NestJS, Express, etc.)
 * - Go (modules with struct definitions)
 * - Python (Flask, Django, FastAPI)
 * - Rust (module systems)
 * - Java, C#, Ruby, PHP, and more
 * 
 * **How It Works:**
 * 1. Reads thonnas-package.json for module_path and wiring_file
 * 2. Discovers ONLY tm- prefixed modules in module directory
 * 3. Sends file + module list to AI with removal instructions
 * 4. AI returns cleaned file with proper syntax preservation
 * 5. Validates and reports what was removed
 * 
 * **AI provider:** Uses installed Thonnas AI components only; preference format
 * `<component_key>:<model>` (e.g. ai-llm-ollama:codellama:7b). Use `mock` for tests.
 * 
 * ⚠️ IMPORTANT: Only tm- modules are removed. Regular modules (e.g., 'common', 
 * 'shared', 'utils') remain in the package.
 * 
 * Example:
 *   Modules directory contains:
 *     - tm-auth/ ← REMOVED
 *     - tm-user/ ← REMOVED
 *     - common/ ← KEPT
 *     - shared/ ← KEPT
 *     - health/ ← KEPT
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';
import { hostGenerate } from './ai-provider-host/host-generate';
import { contentHasExactModuleReference, discoverExactTmModuleReferences } from './discovery';

export interface ModuleRemovalResult {
  originalContent: string;
  cleanedContent: string;
  removedImports: string[];
  removedModules: string[];
  linesRemoved: number;
}

export interface ThonnasPackageMetadata {
  module_path?: string;
  wiring_file?: string;
  wiring_globs?: string[];
}

export interface ModuleRemoverOptions {
  /** Deprecated: host runtime resolves the provider/model from the project (P10b/S3). */
  aiProvider?: string;
}

export interface ModuleRemovalOptions {
  /** Exact tm-* module names to remove. If omitted, remove discovered tm-* minus keepModules. */
  removeModules?: string[];
  /** Exact tm-* module names that must remain, even when discovered. */
  keepModules?: string[];
}

export class ModuleRemover {
  // @intent Host runtime resolves the provider/model from the project (P10b/S3)
  private constructor(private readonly projectRoot: string) {}

  static async create(
    projectRoot: string,
    _options: ModuleRemoverOptions = {},
  ): Promise<ModuleRemover> {
    return new ModuleRemover(projectRoot);
  }

  /**
   * Remove ONLY tm- prefixed modules from wiring file using AI
   * 
   * This method:
   * 1. Reads thonnas-package.json for module_path and wiring_file
   * 2. Discovers ONLY modules with tm- prefix in module_path
   * 3. Uses AI to remove those tm- module imports and references from wiring_file
   * 4. Keeps all other modules (common, shared, utils, etc.) intact
   * 
   * @param componentPath - Path to component root directory
   * @returns Array of removal results (one per wiring file)
   */
  async removeModulesFromComponent(
    componentPath: string,
    options: ModuleRemovalOptions = {},
  ): Promise<ModuleRemovalResult[]> {
    Logger.debug(`Removing ONLY tm- prefixed modules from component using AI: ${componentPath}`);

    // @intent Read thonnas-package.json for module metadata
    const packageJsonPath = path.join(componentPath, 'thonnas-package.json');
    
    if (!(await fs.pathExists(packageJsonPath))) {
      Logger.warn('No thonnas-package.json found - skipping module removal');
      return [];
    }

    const packageJson = await fs.readJSON(packageJsonPath);
    const thonnasMetadata: ThonnasPackageMetadata = packageJson.thonnas || {};

    // Get module path and wiring file from metadata
    const modulePath = thonnasMetadata.module_path;
    const wiringFile = thonnasMetadata.wiring_file;

    if (!modulePath) {
      Logger.verbose('No module_path specified in thonnas-package.json - skipping module removal');
      return [];
    }

    if (!wiringFile) {
      Logger.verbose('No wiring_file specified in thonnas-package.json - skipping module removal');
      return [];
    }

    // Discover tm- modules in module directory
    const fullModulePath = path.join(componentPath, modulePath);
    const discoveredTmModules = await ModuleRemover.discoverTmModules(fullModulePath);
    const tmModules = ModuleRemover.resolveModulesToRemove(discoveredTmModules, options);

    if (tmModules.length === 0) {
      Logger.info('No tm- modules found in module directory');
      return [];
    }

    Logger.info(`Found ${tmModules.length} tm- modules to remove: ${tmModules.join(', ')}`);

    // Remove modules from wiring file using AI
    const wiringFilePath = path.join(componentPath, wiringFile);
    
    if (!(await fs.pathExists(wiringFilePath))) {
      Logger.warn(`Wiring file not found: ${wiringFilePath}`);
      return [];
    }

    Logger.info('Using AI to remove tm- modules from wiring file...');
    const result = await this.removeModulesUsingAi(wiringFilePath, tmModules, modulePath, options);

    return [result];
  }

  /**
   * Discover tm- prefixed module directories ONLY
   *
   * IMPORTANT: Only modules with tm- prefix are discovered and removed.
   * Other modules (e.g., 'common', 'shared', 'utils') are kept in the package.
   *
   * @param modulePath - Path to modules directory
   * @returns Array of tm- prefixed module names (e.g., ['tm-auth', 'tm-user'])
   */
  static async discoverTmModules(modulePath: string): Promise<string[]> {
    if (!(await fs.pathExists(modulePath))) {
      return [];
    }

    // @intent Find ONLY directories starting with tm- prefix
    const entries = await fs.readdir(modulePath, { withFileTypes: true });
    const tmModules = entries
      .filter(entry => entry.isDirectory() && entry.name.startsWith('tm-'))
      .map(entry => entry.name);

    return tmModules;
  }

  // @intent Select removal targets without dropping explicitly kept module wiring
  static resolveModulesToRemove(
    discoveredModules: string[],
    options: ModuleRemovalOptions = {},
  ): string[] {
    const keep = new Set(ModuleRemover.normalizeModuleList(options.keepModules));
    const source =
      options.removeModules !== undefined
        ? ModuleRemover.normalizeModuleList(options.removeModules)
        : ModuleRemover.normalizeModuleList(discoveredModules);
    return source.filter((moduleName) => !keep.has(moduleName));
  }

  // @intent Normalize caller-provided module lists to exact tm-module names
  private static normalizeModuleList(modules: string[] | undefined): string[] {
    return [...new Set((modules ?? []).map((m) => m.trim()).filter((m) => m.startsWith('tm-')))].sort();
  }

  // @intent Clean any wiring file using discovered tm-module refs and keep/remove options
  async cleanFile(
    filePath: string,
    options: ModuleRemovalOptions & { modulePath?: string } = {},
  ): Promise<ModuleRemovalResult> {
    const originalContent = await fs.readFile(filePath, 'utf8');
    const discoveredModules = discoverExactTmModuleReferences(originalContent);
    const tmModules = ModuleRemover.resolveModulesToRemove(discoveredModules, options);
    if (tmModules.length === 0) {
      return {
        originalContent,
        cleanedContent: originalContent,
        removedImports: [],
        removedModules: [],
        linesRemoved: 0,
      };
    }
    return this.removeModulesUsingAi(filePath, tmModules, options.modulePath ?? '', options);
  }

  /**
   * Remove tm- module references using AI (multi-language support)
   * @intent Use model-specific prompts from prompt template system
   */
  private async removeModulesUsingAi(
    filePath: string,
    tmModules: string[],
    modulePath: string,
    options: ModuleRemovalOptions = {},
  ): Promise<ModuleRemovalResult> {
    Logger.debug(`AI: Removing ${tmModules.length} modules from: ${filePath}`);

    const originalContent = await fs.readFile(filePath, 'utf8');
    const fileExtension = path.extname(filePath);
    const fileName = path.basename(filePath);

    const language = this.detectLanguage(fileExtension);
    const keepModules = ModuleRemover.normalizeModuleList(options.keepModules);

    const system = buildRemoveModulesSystemPrompt({ tmModules, keepModules, language });
    const user = buildRemoveModulesUserPrompt({
      fileContent: originalContent,
      tmModules,
      keepModules,
      fileName,
      language,
    });

    // @intent Run module removal through the host AI runtime (use case: module_removal)
    const response = await hostGenerate(this.projectRoot, {
      useCase: 'module_removal',
      system,
      user,
      temperature: 0.1,
    });

    if (!response.content) {
      throw new Error('AI module removal failed: No content returned');
    }

    const cleanedContent = this.extractCleanedContent(response.content, fileExtension);

    // @intent Analyze what was removed
    const analysis = this.analyzeRemoval(originalContent, cleanedContent, tmModules);

    Logger.info(`AI removed ${analysis.removedImports.length} imports and ${analysis.removedModules.length} module references`);
    Logger.debug(`Removed ${analysis.linesRemoved} lines total`);

    return {
      originalContent,
      cleanedContent,
      removedImports: analysis.removedImports,
      removedModules: analysis.removedModules,
      linesRemoved: analysis.linesRemoved
    };
  }


  /**
   * Detect programming language from file extension
   */
  private detectLanguage(extension: string): string {
    const langMap: Record<string, string> = {
      '.ts': 'typescript',
      '.js': 'javascript',
      '.go': 'go',
      '.py': 'python',
      '.rs': 'rust',
      '.java': 'java',
      '.cs': 'csharp',
      '.rb': 'ruby',
      '.php': 'php',
      '.dart': 'dart'
    };
    return langMap[extension] || 'text';
  }

  /**
   * Extract cleaned content from AI response (remove markdown if present)
   */
  private extractCleanedContent(aiResponse: string, fileExtension: string): string {
    const language = this.detectLanguage(fileExtension);
    
    // @intent Try to extract code from markdown block
    const codeBlockRegex = new RegExp(`\`\`\`${language}?\\s*\\n([\\s\\S]*?)\\n\`\`\``, 'm');
    const match = aiResponse.match(codeBlockRegex);
    
    if (match) {
      return match[1];
    }

    // @intent Fallback: try any code block
    const genericCodeBlock = /```[\w]*\s*\n([\s\S]*?)\n```/m;
    const genericMatch = aiResponse.match(genericCodeBlock);
    
    if (genericMatch) {
      return genericMatch[1];
    }

    // @intent No markdown found, return as-is (AI might have returned clean code directly)
    return aiResponse.trim();
  }

  /**
   * Analyze what was removed by comparing original and cleaned content
   */
  private analyzeRemoval(
    original: string,
    cleaned: string,
    tmModules: string[]
  ): { removedImports: string[]; removedModules: string[]; linesRemoved: number } {
    const originalLines = original.split('\n');
    const cleanedLines = cleaned.split('\n');

    const removedImports: Set<string> = new Set();
    const removedModules: Set<string> = new Set();

    // @intent Find lines that were removed
    for (const line of originalLines) {
      if (!cleanedLines.includes(line)) {
        // Check if it's an import line
        const importMatch = line.match(/import\s+{\s*([^}]+)\s*}\s+from/);
        if (importMatch) {
          removedImports.add(importMatch[1].trim());
        }

        // Check if it's a module reference
        for (const tmModule of tmModules) {
          if (contentHasExactModuleReference(line, tmModule) || line.match(/[A-Z][a-zA-Z0-9]+Module/)) {
            const moduleMatch = line.match(/([A-Z][a-zA-Z0-9]+Module)/);
            if (moduleMatch) {
              removedModules.add(moduleMatch[1]);
            }
          }
        }
      }
    }

    return {
      removedImports: Array.from(removedImports),
      removedModules: Array.from(removedModules),
      linesRemoved: originalLines.length - cleanedLines.length
    };
  }

  /**
   * Write cleaned content to a new file
   */
  async removeAndSave(
    inputPath: string,
    outputPath: string,
    tmModules: string[],
    modulePath: string,
    options: ModuleRemovalOptions = {},
  ): Promise<ModuleRemovalResult> {
    const modulesToRemove = ModuleRemover.resolveModulesToRemove(tmModules, options);
    const result =
      modulesToRemove.length === 0
        ? await this.cleanFile(inputPath, { removeModules: [], keepModules: options.keepModules, modulePath })
        : await this.removeModulesUsingAi(inputPath, modulesToRemove, modulePath, options);
    await fs.writeFile(outputPath, result.cleanedContent, 'utf8');
    Logger.debug(`Wrote cleaned content to: ${outputPath}`);
    return result;
  }

  /**
   * Check if a component needs module removal
   */
  static async needsRemoval(componentPath: string): Promise<boolean> {
    // @intent Check if component has thonnas-package.json with module metadata
    const packageJsonPath = path.join(componentPath, 'thonnas-package.json');
    
    if (!(await fs.pathExists(packageJsonPath))) {
      return false;
    }

    const packageJson = await fs.readJSON(packageJsonPath);
    const thonnasMetadata: ThonnasPackageMetadata = packageJson.thonnas || {};

    return !!(thonnasMetadata.module_path && thonnasMetadata.wiring_file);
  }
}

/** @intent Shared discovery for ModuleRemover and component build `--ai-provider inline` */
export interface ComponentModuleRemovalPlan {
  wiringFilePath: string;
  wiringRelativePath: string;
  tmModules: string[];
  packageName: string;
}

export async function getComponentModuleRemovalPlan(
  componentPath: string,
): Promise<ComponentModuleRemovalPlan | null> {
  const packageJsonPath = path.join(componentPath, 'thonnas-package.json');
  if (!(await fs.pathExists(packageJsonPath))) {
    return null;
  }

  const packageJson = await fs.readJSON(packageJsonPath);
  const thonnasMetadata: ThonnasPackageMetadata = packageJson.thonnas || {};
  const modulePathRel = thonnasMetadata.module_path;
  const wiringFileRel = thonnasMetadata.wiring_file;
  if (!modulePathRel || !wiringFileRel) {
    return null;
  }

  const fullModulePath = path.join(componentPath, modulePathRel);
  const tmModules = await ModuleRemover.discoverTmModules(fullModulePath);
  if (tmModules.length === 0) {
    return null;
  }

  const wiringFilePath = path.join(componentPath, wiringFileRel);
  if (!(await fs.pathExists(wiringFilePath))) {
    return null;
  }

  const packageName =
    typeof packageJson.name === 'string' && packageJson.name.length > 0
      ? packageJson.name
      : path.basename(componentPath);

  return {
    wiringFilePath,
    wiringRelativePath: wiringFileRel.replace(/\\/g, '/'),
    tmModules,
    packageName,
  };
}

// @intent Model-agnostic module-removal system prompt (host provider tunes specifics)
function buildRemoveModulesSystemPrompt(params: {
  tmModules: string[];
  keepModules: string[];
  language: string;
}): string {
  const removeList = params.tmModules.length ? params.tmModules.join(', ') : '(none)';
  const keepList = params.keepModules.length ? params.keepModules.join(', ') : '(none)';
  return `You are a code refactoring assistant specialized in removing module dependencies from wiring files.

Your task: Remove ONLY the explicitly listed tm- prefixed module references from the provided wiring file while preserving all other code structure and syntax.

Rules:
1. Remove only these modules: ${removeList}
2. Keep these modules even though they are tm-*: ${keepList}
3. Never remove a target module or direct dependency module when it appears in the keep list
4. Remove imports from the listed tm- modules (e.g., import { AuthModule } from './modules/tm-auth/...')
5. Remove listed tm- module references in module arrays/lists
6. Preserve non-tm-* code and keep ALL other imports and modules (common, shared, utils, health, etc.)
7. Do not remove unrelated tm-* modules unless they are explicitly listed for removal
8. Preserve exact formatting, indentation, and comments
9. Maintain valid syntax for the file's language
10. Do NOT add explanations or comments
11. Return ONLY the cleaned code

Output format:
- Return the complete file content with only the requested tm- references removed
- Preserve all whitespace and formatting
- Ensure valid ${params.language} syntax`;
}

// @intent Model-agnostic module-removal user prompt with the file body to clean
function buildRemoveModulesUserPrompt(params: {
  fileContent: string;
  tmModules: string[];
  keepModules: string[];
  fileName: string;
  language: string;
}): string {
  const { fileContent, tmModules, keepModules, fileName, language } = params;

  let prompt = `File: ${fileName}\n`;
  prompt += `Language: ${language}\n\n`;

  prompt += `Remove only these modules:\n`;
  prompt += tmModules.map((m) => `- ${m}`).join('\n');
  prompt += `\n\n`;

  prompt += `Keep these modules even though they are tm-*:\n`;
  prompt += keepModules.length ? keepModules.map((m) => `- ${m}`).join('\n') : '- (none)';
  prompt += `\n\n`;

  prompt += `Never remove the target module or direct dependency modules listed above as keep modules.\n`;
  prompt += `Preserve non-tm-* code and all other modules (common, shared, utils, health, etc.) intact.\n\n`;

  prompt += `Original file content:\n\n`;
  prompt += `\`\`\`${language}\n`;
  prompt += fileContent;
  prompt += `\n\`\`\`\n\n`;

  prompt += `OUTPUT: Complete file with only the listed tm- modules removed (no explanations, no markdown)\n`;

  return prompt;
}

