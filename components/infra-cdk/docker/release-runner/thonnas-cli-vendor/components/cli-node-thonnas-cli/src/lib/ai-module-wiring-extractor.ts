import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { Logger } from './logger';
import { HostWiringAiProvider } from './ai-provider-host/host-ai-provider';
import { exec } from 'child_process';
import { promisify } from 'util';
import { CLI_CONFIG } from './config';
import { WiringGuideParser, WiringGuide } from './wiring-guide-parser';
import { injectWiringAnchorsIntoPatch } from './wiring-intent-anchor';

const execAsync = promisify(exec);

/**
 * AI-assisted module wiring patch extractor
 * 
 * Approach: Ask AI to REMOVE module references, then use git diff to create patch.
 * This is much simpler for AI than generating diff format directly.
 * 
 * @example
 * ```typescript
 * const extractor = new AIModuleWiringExtractor(aiProvider);
 * const result = await extractor.extractModuleWiringPatch({
 *   moduleName: 'tm-health',
 *   wiringFilePath: './src/app.module.ts',
 *   language: 'typescript',
 *   framework: 'nestjs',
 *   componentPath: './components/api-nest'
 * });
 * ```
 */
export class AIModuleWiringExtractor {
  constructor(private aiProvider: HostWiringAiProvider) {}

  /**
   * Extract module wiring patch using AI to remove references, then git diff
   */
  async extractModuleWiringPatch(params: {
    moduleName: string;
    moduleNames?: string[];
    wiringFilePath: string;
    wiringFileContent?: string;
    language: string;
    framework?: string;
    componentPath: string;
    aiProvider?: string;
    /** Registry baseline; when set, patch is diff(baseline → filtered) for applyPatchToBaseline. */
    baselineContent?: string;
  }): Promise<{
    patchContent: string;
    originalContent: string;
    contentWithoutModule: string;
    confidence: number;
    notes: string[];
  }> {
    const { moduleName, wiringFilePath, wiringFileContent, language, framework, componentPath, aiProvider } = params;
    const moduleNames = params.moduleNames?.length ? params.moduleNames : [moduleName];

    Logger.debug(`AIModuleWiringExtractorV2: Extracting wiring patch for ${moduleNames.join(', ')}`);

    // @intent Read original wiring file content
    const originalContent = wiringFileContent ?? (await fs.readFile(wiringFilePath, 'utf8'));

    // @intent Load component-specific wiring guide
    const componentKey = path.basename(componentPath);
    const wiringGuide = await WiringGuideParser.loadGuide(componentPath, componentKey);

    // @intent Build prompt asking AI to REMOVE module references
    const prompt = this.buildRemovalPrompt({
      language,
      framework,
      moduleName,
      moduleNames,
      wiringFileContent: originalContent,
      wiringFilePath: path.relative(componentPath, wiringFilePath),
      componentKey,
      wiringGuide,
    });

    const relPath = path.relative(componentPath, wiringFilePath).replace(/\\/g, '/');
    Logger.info(`Calling ${this.aiProvider.name} to remove ${moduleNames.join(', ')} from ${relPath}...`);

    try {
      // @intent Check if AI provider is available
      const isAvailable = await this.aiProvider.isAvailable();
      if (!isAvailable) {
        throw new Error(`AI provider '${this.aiProvider.name}' is not available`);
      }

      // @intent Call AI to generate file WITHOUT the module
      const contentWithoutModule = await this.aiProvider.generate({
        system: prompt.system,
        user: prompt.user,
        temperature: 0.1, // Very low temperature for deterministic removal
        maxTokens: 4096,  // Larger for full file output
      });

      Logger.debug(`AI Response (first 500 chars): ${contentWithoutModule.substring(0, 500)}`);

      // @intent Clean up AI response (remove markdown formatting if present)
      const cleanedContent = this.cleanAIResponse(contentWithoutModule);
      
      // @intent Keep AI diff scratch data outside source repos for clean-tree builds
      const tempDir = await this.createTempDir('thonnas-ai-wiring');
      try {
        const debugFile = path.join(tempDir, `ai-response-${moduleName}-${path.basename(wiringFilePath)}.txt`);
        await fs.writeFile(debugFile, `=== RAW AI RESPONSE ===\n${contentWithoutModule}\n\n=== CLEANED CONTENT ===\n${cleanedContent}`);

        const beforeFile = path.join(tempDir, 'before-' + path.basename(wiringFilePath));
        const afterFile = path.join(tempDir, 'after-' + path.basename(wiringFilePath));

        // @intent Diff baseline→filtered when baseline is known so applyPatchToBaseline succeeds
        const beforeContent =
          typeof params.baselineContent === 'string' ? params.baselineContent : cleanedContent;
        await fs.writeFile(beforeFile, beforeContent);
        await fs.writeFile(afterFile, originalContent);

        // @intent Generate patch using git diff
        Logger.debug('Generating patch using git diff...');
        const { stdout: patchContent } = await execAsync(
          `git diff --no-index --no-color "${beforeFile}" "${afterFile}"`,
          { cwd: tempDir }
        ).catch(async (error) => {
          // git diff returns exit code 1 when files differ, which is expected
          if (error.code === 1 && error.stdout) {
            return { stdout: error.stdout };
          }
          throw error;
        });

        Logger.debug(`AI wiring scratch dir: ${tempDir}`);

        // @intent Fix patch header to use correct file path
        const relativePath = path.relative(componentPath, wiringFilePath);
        const fixedPatch = this.fixPatchHeader(patchContent, relativePath);

        // @intent Guarantee install-time wiring additions carry @intent anchors (P10d)
        const anchoredPatch = injectWiringAnchorsIntoPatch(fixedPatch, moduleName, language);

        // @intent Validate the generated patch
        const validation = this.validatePatch(anchoredPatch, originalContent, moduleNames);

        Logger.success(`✓ Patch generated with ${validation.confidence * 100}% confidence`);
        if (validation.notes.length > 0) {
          validation.notes.forEach(note => Logger.debug(`  - ${note}`));
        }

        return {
          patchContent: anchoredPatch,
          originalContent,
          contentWithoutModule: cleanedContent,
          confidence: validation.confidence,
          notes: validation.notes,
        };
      } finally {
        await fs.remove(tempDir).catch((err) => Logger.debug(`Cleanup AI wiring temp dir: ${err.message}`));
      }

    } catch (error: any) {
      Logger.error(`AI patch extraction failed: ${error.message}`);
      throw new Error(`Failed to extract module wiring patch: ${error.message}`);
    }
  }

  /**
   * Build prompt asking AI to remove all module references
   */
  private buildRemovalPrompt(params: {
    language: string;
    framework?: string;
    moduleName: string;
    moduleNames?: string[];
    wiringFileContent: string;
    wiringFilePath: string;
    componentKey: string;
    wiringGuide: WiringGuide | null;
  }): { system: string; user: string } {
    const { language, framework, moduleName, moduleNames, wiringFileContent, wiringFilePath, componentKey, wiringGuide } = params;
    const modulesToRemove = moduleNames?.length ? moduleNames : [moduleName];

    const system = `You are a code editing assistant. Your ONLY job is to remove lines from a file.

OUTPUT FORMAT RULES (CRITICAL):
- Output ONLY the file content
- NO explanations before or after
- NO markdown code blocks (\`\`\`)
- NO comments like "here's the result"
- First character = start of file
- Last character = end of file
- Output must be valid ${language} code

TASK:
1. Identify all symbols related to the target module
2. Remove lines containing those symbols
3. Output the modified file`;


    const moduleLabel = modulesToRemove.join(', ');
    
    let user = `TASK: Remove these tm-* modules from ${componentKey} ${language} file: ${moduleLabel}\n\n`;

    // @intent Use component-specific example if available
    if (wiringGuide?.unwiringExample) {
      const example = wiringGuide.unwiringExample;
      
      user += `EXAMPLE (from ${componentKey} component):\n\n`;
      user += `INPUT FILE (with module):\n`;
      user += example.inputCode + `\n\n`;
      
      if (example.symbols.length > 0) {
        user += `Symbols to remove:\n`;
        example.symbols.forEach(symbol => {
          user += `- ${symbol}\n`;
        });
        user += `\n`;
      }
      
      user += `OUTPUT (module removed):\n`;
      user += example.outputCode + `\n\n`;
      
      if (example.explanation) {
        user += `What changed: ${example.explanation}\n\n`;
      }
    } else {
      // @intent Fallback to generic TypeScript/NestJS example
      Logger.debug(`No unwiring example found for ${componentKey}, using generic example`);
      
      user += `EXAMPLE (generic pattern):\n\n`;
      user += `INPUT FILE (with tm-example):\n`;
      user += `import { Module } from '@nestjs/common';\n`;
      user += `// @intent [tm-example] wire tm-example\n`;
      user += `import { TmExampleModule } from './modules/tm-example/example.module';\n`;
      user += `// @intent [tm-user] wire tm-user\n`;
      user += `import { TmUserModule } from './modules/tm-user/user.module';\n\n`;
      user += `@Module({\n`;
      user += `  imports: [\n`;
      user += `    // @intent [tm-example] wire tm-example\n`;
      user += `    TmExampleModule,\n`;
      user += `    // @intent [tm-user] wire tm-user\n`;
      user += `    TmUserModule,\n`;
      user += `  ],\n`;
      user += `})\n\n`;

      user += `Symbols for "tm-example": TmExampleModule, /tm-example/\n\n`;

      user += `OUTPUT (tm-example removed, including its @intent anchors):\n`;
      user += `import { Module } from '@nestjs/common';\n`;
      user += `// @intent [tm-user] wire tm-user\n`;
      user += `import { TmUserModule } from './modules/tm-user/user.module';\n\n`;
      user += `@Module({\n`;
      user += `  imports: [\n`;
      user += `    // @intent [tm-user] wire tm-user\n`;
      user += `    TmUserModule,\n`;
      user += `  ],\n`;
      user += `})\n\n`;

      user += `Notice: removed the import + registration AND the matching "@intent [tm-example]" anchor lines; kept tm-user and its anchors.\n\n`;
      user += `---\n\n`;
    }

    // Now the actual task
    user += `YOUR TASK: Remove only these modules: ${moduleLabel}\n\n`;
    user += `Symbols to find:\n`;
    for (const moduleToRemove of modulesToRemove) {
      const baseName = moduleToRemove.replace(/^tm-/, '');
      const pascalCase = baseName.split('-').map(p => p.charAt(0).toUpperCase() + p.slice(1)).join('');
      user += `- ${moduleToRemove}: Tm${pascalCase}Module, ${pascalCase}Module, /${moduleToRemove}/, @thonnas/${moduleToRemove}\n`;
    }
    user += `\nKeep every other tm-* module and all non-tm-* code intact.\n`;
    user += `When you remove a module, ALSO remove its matching "// @intent [<module>] ..." anchor line(s). Preserve "@intent [..]" anchors for modules you keep.\n\n`;

    user += `INPUT FILE:\n${wiringFileContent}\n\n`;

    user += `OUTPUT (file with only the listed modules removed):\n`;

    return { system, user };
  }

  /**
   * Clean AI response (aggressively remove markdown and explanations)
   */
  private cleanAIResponse(response: string): string {
    let cleaned = response.trim();

    // Remove markdown code blocks (multiple passes for nested blocks)
    for (let i = 0; i < 3; i++) {
      // Match ```lang\n...\n```
      const codeBlockRegex = /```[\w]*\n([\s\S]*?)\n```/gm;
      if (codeBlockRegex.test(cleaned)) {
        cleaned = cleaned.replace(codeBlockRegex, '$1');
      }
    }

    // Remove common AI explanation patterns
    const explanationPatterns = [
      /^Here is.*?:\s*/i,
      /^Here's.*?:\s*/i,
      /^The following.*?:\s*/i,
      /^Below is.*?:\s*/i,
      /^This is.*?:\s*/i,
      /^I've.*?:\s*/i,
      /^As you can see.*$/gim,
      /^Note that.*$/gim,
      /^This patch.*$/gim,
    ];

    for (const pattern of explanationPatterns) {
      cleaned = cleaned.replace(pattern, '');
    }

    // Remove leading/trailing backticks
    cleaned = cleaned.replace(/^`+|`+$/gm, '');

    // If the response starts with "import" or "package", it's likely the file
    // Everything before that is explanation
    const importMatch = cleaned.match(/(^import\s|^package\s)/m);
    if (importMatch && importMatch.index && importMatch.index > 0) {
      cleaned = cleaned.substring(importMatch.index);
    }

    return cleaned.trim();
  }

  /**
   * Fix patch header to use correct file paths
   */
  private fixPatchHeader(patchContent: string, correctPath: string): string {
    // @intent Normalize path to use forward slashes for cross-platform compatibility
    const normalizedPath = correctPath.replace(/\\/g, '/');
    
    const lines = patchContent.split('\n');
    
    // @intent Fix all patch header lines to use correct, normalized paths
    // 1. diff --git line (first line)
    // 2. --- line (shows "before" file)
    // 3. +++ line (shows "after" file)
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('diff --git ')) {
        // Replace both a/ and b/ paths with normalized component-relative path
        lines[i] = `diff --git a/${normalizedPath} b/${normalizedPath}`;
      } else if (lines[i].startsWith('--- ')) {
        lines[i] = `--- a/${normalizedPath}`;
      } else if (lines[i].startsWith('+++ ')) {
        lines[i] = `+++ b/${normalizedPath}`;
      }
    }

    return lines.join('\n');
  }

  /**
   * Validate the generated patch
   */
  private validatePatch(
    patchContent: string,
    originalContent: string,
    moduleNames: string[]
  ): {
    confidence: number;
    notes: string[];
  } {
    const notes: string[] = [];
    let confidence = 1.0; // Start with high confidence

    // Check 1: Patch has proper unified diff format
    if (!patchContent.includes('---') || !patchContent.includes('+++')) {
      notes.push('Warning: Patch may not be in proper unified diff format');
      confidence -= 0.3;
    }

    // Check 2: Patch references at least one requested module name
    if (!moduleNames.some((moduleName) => patchContent.includes(moduleName))) {
      notes.push(`Warning: Patch does not reference requested module names '${moduleNames.join(', ')}'`);
      confidence -= 0.2;
    }

    // Check 3: Patch has additions (lines starting with +)
    const hasAdditions = patchContent.split('\n').some(line => line.startsWith('+') && !line.startsWith('+++'));
    if (!hasAdditions) {
      notes.push('Warning: Patch does not contain any additions');
      confidence -= 0.3;
    }

    // Check 4: Patch has proper hunk headers
    if (!patchContent.includes('@@')) {
      notes.push('Warning: Patch missing hunk headers (@@)');
      confidence -= 0.2;
    }

    // Check 5: No deletions (should only add, not remove)
    const hasDeletions = patchContent.split('\n').some(line => line.startsWith('-') && !line.startsWith('---'));
    if (hasDeletions) {
      notes.push('Info: Patch contains deletions (may indicate moved code)');
      // Don't reduce confidence - deletions can be valid if code was moved
    }

    confidence = Math.max(0, Math.min(1, confidence)); // Clamp between 0 and 1

    if (confidence < CLI_CONFIG.AI_CONFIDENCE.WARNING_THRESHOLD) {
      Logger.warn(`Low confidence patch (${(confidence * 100).toFixed(0)}%). Manual review recommended.`);
    }

    return {
      confidence,
      notes,
    };
  }

  /**
   * Load component-specific module wiring guide if it exists
   */

  // @intent Honor short temp env overrides for Windows path-limit sensitive AI diffing
  private async createTempDir(prefix: string): Promise<string> {
    const tempRoot = process.env.TMPDIR || process.env.TMP || process.env.TEMP || os.tmpdir();
    await fs.ensureDir(tempRoot);
    const tempDir = path.join(
      tempRoot,
      `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    await fs.ensureDir(tempDir);
    return tempDir;
  }

  /**
   * Fallback: Use regex-based removal
   */
  async fallbackRemoval(params: {
    moduleName: string;
    wiringFilePath: string;
    language: string;
  }): Promise<string> {
    Logger.warn('Using fallback regex-based module removal');

    const { moduleName, wiringFilePath } = params;
    const wiringFileContent = await fs.readFile(wiringFilePath, 'utf8');

    // Generate module symbol variations
    const moduleSymbols = this.generateModuleSymbols(moduleName, params.language);
    Logger.debug(`Removing symbols: ${moduleSymbols.join(', ')}`);

    const lines = wiringFileContent.split('\n');
    const filteredLines = lines.filter(line => {
      // Skip commented lines
      if (line.trim().startsWith('//') || line.trim().startsWith('*') || line.trim().startsWith('#')) {
        return true; // Keep comments
      }

      // Check if line contains any module symbol
      for (const symbol of moduleSymbols) {
        if (line.includes(symbol)) {
          Logger.debug(`Removing line: ${line.trim()}`);
          return false; // Remove this line
        }
      }

      return true; // Keep this line
    });

    return filteredLines.join('\n');
  }

  /**
   * Generate likely module symbol names from module name
   */
  private generateModuleSymbols(moduleName: string, language: string): string[] {
    const symbols: string[] = [];

    // Remove tm- prefix for symbol generation
    const baseName = moduleName.replace(/^tm-/, '');

    if (language === 'typescript' || language === 'javascript') {
      // PascalCase with Module suffix: TmHealthModule
      const pascalCase = baseName
        .split('-')
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');
      symbols.push(`Tm${pascalCase}Module`);
      symbols.push(`${pascalCase}Module`);
    } else if (language === 'go') {
      // Go package name: tmhealth
      symbols.push(baseName.replace(/-/g, ''));
    }

    // Always include the original module name
    symbols.push(moduleName);

    return symbols;
  }
}


