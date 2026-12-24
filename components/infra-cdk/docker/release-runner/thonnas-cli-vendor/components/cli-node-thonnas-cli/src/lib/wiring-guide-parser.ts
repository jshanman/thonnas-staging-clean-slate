import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';
import { CLI_CONFIG } from './config';

/**
 * Structured wiring/unwiring example from component guide
 */
export interface WiringExample {
  inputCode: string;
  outputCode: string;
  symbols: string[];
  explanation: string;
}

/**
 * Parsed wiring guide data from component
 */
export interface WiringGuide {
  wiringExample?: WiringExample;
  unwiringExample?: WiringExample;
  componentKey: string;
  language: string;
  framework?: string;
  hasGuide: boolean;
}

/**
 * Parser for component module wiring guides
 * 
 * Extracts structured examples from markdown guides that components provide.
 * These examples are used to generate AI prompts for module wiring operations.
 * 
 * @example
 * ```typescript
 * const guide = await WiringGuideParser.loadGuide('components/api-nest');
 * if (guide.unwiringExample) {
 *   // Use example in AI prompt
 *   const prompt = buildPrompt(guide.unwiringExample);
 * }
 * ```
 */
export class WiringGuideParser {
  /**
   * Load and parse wiring guide for a component
   * 
   * @param componentPath Path to component root
   * @param componentKey Component identifier (e.g., 'api-nest')
   * @returns Parsed wiring guide or null if not found
   */
  public static async loadGuide(
    componentPath: string,
    componentKey: string
  ): Promise<WiringGuide | null> {
    // @intent Try standard locations for wiring guide
    for (const relativePath of CLI_CONFIG.WIRING_GUIDE_PATHS) {
      const guidePath = path.join(componentPath, relativePath);
      
      if (await fs.pathExists(guidePath)) {
        Logger.debug(`Found wiring guide: ${guidePath}`);
        
        const content = await fs.readFile(guidePath, 'utf8');
        return this.parse(content, componentKey);
      }
    }
    
    Logger.debug(`No wiring guide found for component: ${componentKey}`);
    return null;
  }

  /**
   * When {@link parse} yields hasGuide false, explains why (for validation UX).
   * @intent Surface actionable parse-failure reasons in package validation; keep Logger.debug for deep trace.
   * Contract: headings in {@link CLI_CONFIG.WIRING_GUIDE_SECTIONS}; full example: `test/unit/wiring-guide-fixture.ts` (`makeModuleWiringGuideMarkdown`).
   */
  public static explainWhyNotParseable(content: string): string[] {
    if (content === undefined || content === null || content.trim() === '') {
      return [
        'Wiring guide file is empty or whitespace-only (no readable markdown).',
      ];
    }

    const { WIRING, UNWIRING, INPUT, OUTPUT } = CLI_CONFIG.WIRING_GUIDE_SECTIONS;
    const wBody = this.getSectionBody(content, WIRING);
    const uBody = this.getSectionBody(content, UNWIRING);

    const wComplete =
      !!wBody &&
      !!this.extractCodeBlock(wBody, INPUT) &&
      !!this.extractCodeBlock(wBody, OUTPUT);
    const uComplete =
      !!uBody &&
      !!this.extractCodeBlock(uBody, INPUT) &&
      !!this.extractCodeBlock(uBody, OUTPUT);

    if (wComplete || uComplete) {
      return [];
    }

    if (!wBody && !uBody) {
      return [
        `Missing top-level sections "${WIRING}" and "${UNWIRING}". Include at least one, each with "${INPUT}" and "${OUTPUT}" headings followed by fenced code blocks (see test/unit/wiring-guide-fixture.ts and CLI_CONFIG.WIRING_GUIDE_SECTIONS).`,
      ];
    }

    const issues: string[] = [];
    const pushSectionIssues = (body: string | undefined, sectionTitle: string): void => {
      if (!body) {
        issues.push(`Missing top-level section "${sectionTitle}".`);
        return;
      }
      const hasIn = !!this.extractCodeBlock(body, INPUT);
      const hasOut = !!this.extractCodeBlock(body, OUTPUT);
      const missing: string[] = [];
      if (!hasIn) missing.push(INPUT);
      if (!hasOut) missing.push(OUTPUT);
      if (missing.length > 0) {
        issues.push(
          `In "${sectionTitle}": expected ${missing.join(' and ')} each followed by a fenced code block (\`\`\`).`,
        );
      }
    };

    pushSectionIssues(wBody, WIRING);
    pushSectionIssues(uBody, UNWIRING);

    if (issues.length === 0) {
      issues.push(
        'Could not parse wiring examples from this file. Run with --debug for parser trace.',
      );
    }
    return issues;
  }

  /**
   * Parse wiring guide markdown content
   * 
   * @param content Markdown content of wiring guide
   * @param componentKey Component identifier
   * @returns Parsed wiring guide data
   */
  public static parse(content: string, componentKey: string): WiringGuide {
    // @intent Extract metadata from guide header
    const language = this.extractLanguage(content);
    const framework = this.extractFramework(content);

    // @intent Parse wiring and unwiring examples
    const wiringExample = this.extractWiringExample(content);
    const unwiringExample = this.extractUnwiringExample(content);

    return {
      componentKey,
      language,
      framework,
      wiringExample,
      unwiringExample,
      hasGuide: !!(wiringExample || unwiringExample),
    };
  }

  /**
   * Extract unwiring example from guide
   * Used for module package creation (removing module to generate patch)
   */
  private static extractUnwiringExample(content: string): WiringExample | undefined {
    return this.extractExample(content, CLI_CONFIG.WIRING_GUIDE_SECTIONS.UNWIRING);
  }

  /**
   * Extract wiring example from guide
   * Used for module installation (adding module back)
   */
  private static extractWiringExample(content: string): WiringExample | undefined {
    return this.extractExample(content, CLI_CONFIG.WIRING_GUIDE_SECTIONS.WIRING);
  }

  /**
   * @intent Return markdown body after a ## section header until the next ## (not ###) heading or EOF
   */
  private static getSectionBody(content: string, sectionHeader: string): string | undefined {
    const escapedHeader = this.escapeRegex(sectionHeader);
    const sectionRegex = new RegExp(`${escapedHeader}([\\s\\S]*?)(?=\\n## (?!#)[A-Z]|$)`, 'i');
    const sectionMatch = content.match(sectionRegex);
    return sectionMatch ? sectionMatch[1] : undefined;
  }

  private static extractExample(content: string, sectionHeader: string): WiringExample | undefined {
    const section = this.getSectionBody(content, sectionHeader);
    if (!section) {
      Logger.debug(`Could not find section: ${sectionHeader}`);
      return undefined;
    }

    // @intent Extract input code (before state) - look in "### Basic Module" subsection
    const inputCode = this.extractCodeBlock(section, CLI_CONFIG.WIRING_GUIDE_SECTIONS.INPUT);
    if (!inputCode) {
      Logger.debug(`No input code found in ${sectionHeader} section`);
      return undefined;
    }

    // @intent Extract output code (after state)
    const outputCode = this.extractCodeBlock(section, CLI_CONFIG.WIRING_GUIDE_SECTIONS.OUTPUT);
    if (!outputCode) {
      Logger.debug(`No output code found in ${sectionHeader} section`);
      return undefined;
    }

    // @intent Extract symbols list
    const symbols = this.extractSymbols(section);

    // @intent Extract explanation
    const explanation = this.extractExplanation(section);

    return {
      inputCode,
      outputCode,
      symbols,
      explanation,
    };
  }

  /**
   * Escape special regex characters
   */
  private static escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Extract code block following a specific header
   */
  private static extractCodeBlock(content: string, header: string): string | undefined {
    // Match header followed by code block - allow optional language specifier and optional newline
    const escapedHeader = this.escapeRegex(header);
    const regex = new RegExp(`${escapedHeader}[\\s\\S]*?\`\`\`[\\w]*\\n?([\\s\\S]*?)\\n\`\`\``, 'i');
    const match = content.match(regex);
    
    return match ? match[1].trim() : undefined;
  }

  /**
   * Extract symbols list from section
   */
  private static extractSymbols(section: string): string[] {
    const symbolsHeader = this.escapeRegex(CLI_CONFIG.WIRING_GUIDE_SECTIONS.SYMBOLS);
    const regex = new RegExp(`${symbolsHeader}([\\s\\S]*?)(?=####|$)`, 'i');
    const match = section.match(regex);
    
    if (!match) {
      return [];
    }

    // Extract list items (lines starting with - or *)
    const listItemRegex = /^[\s]*[-*]\s+(.+)$/gm;
    const symbols: string[] = [];
    let itemMatch;
    
    while ((itemMatch = listItemRegex.exec(match[1])) !== null) {
      symbols.push(itemMatch[1].trim());
    }

    return symbols;
  }

  /**
   * Extract explanation text
   */
  private static extractExplanation(section: string): string {
    const explanationHeader = this.escapeRegex(CLI_CONFIG.WIRING_GUIDE_SECTIONS.EXPLANATION);
    const regex = new RegExp(`${explanationHeader}([\\s\\S]*?)(?=####|$)`, 'i');
    const match = section.match(regex);
    
    if (!match) {
      return '';
    }

    // Clean up markdown formatting
    return match[1].trim().replace(/^[-*]\s+/gm, '').trim();
  }

  /**
   * Extract language from guide metadata
   */
  private static extractLanguage(content: string): string {
    // Look for "Language: X" (with markdown bold **Language**)
    const langMatch = content.match(/\*\*Language\*\*:\s*(\w+)/i);
    if (langMatch) {
      return langMatch[1].toLowerCase();
    }

    // Try without bold
    const plainMatch = content.match(/Language:\s*(\w+)/i);
    if (plainMatch) {
      return plainMatch[1].toLowerCase();
    }

    // Infer from title (e.g., "TypeScript Module Wiring Guide")
    const titleMatch = content.match(/^#\s+(\w+)\s+/m);
    if (titleMatch) {
      const title = titleMatch[1].toLowerCase();
      if (title.includes('typescript') || title.includes('ts')) return 'typescript';
      if (title.includes('javascript') || title.includes('js')) return 'javascript';
      if (title.includes('go') || title.includes('golang')) return 'go';
      if (title.includes('python') || title.includes('py')) return 'python';
      if (title.includes('dart') || title.includes('flutter')) return 'dart';
    }

    return 'unknown';
  }

  /**
   * Extract framework from guide metadata
   */
  private static extractFramework(content: string): string | undefined {
    // Look for "Framework: X" (with markdown bold **Framework**)
    const frameworkMatch = content.match(/\*\*Framework\*\*:\s*(.+)/i);
    if (frameworkMatch) {
      // Extract just the framework name (before newline, parenthesis, or extra details)
      let framework = frameworkMatch[1].split('\n')[0].trim();
      // Take only first word or words before parenthesis/number
      framework = framework.split(/[\d(]/)[0].trim();
      return framework;
    }

    // Try without bold
    const plainMatch = content.match(/Framework:\s*(.+)/i);
    if (plainMatch) {
      let framework = plainMatch[1].split('\n')[0].trim();
      framework = framework.split(/[\d(]/)[0].trim();
      return framework;
    }

    // Infer from title
    const titleMatch = content.match(/^#\s+.*?(\w+)\s+Module Wiring Guide/mi);
    if (titleMatch) {
      const framework = titleMatch[1].toLowerCase();
      if (framework === 'nestjs') return 'NestJS';
      if (framework === 'angular') return 'Angular';
      if (framework === 'flutter') return 'Flutter';
      if (framework === 'gin') return 'Gin';
    }

    return undefined;
  }
}


