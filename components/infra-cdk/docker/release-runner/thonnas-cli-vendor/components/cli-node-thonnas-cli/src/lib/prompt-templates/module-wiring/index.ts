import { ModuleWiringPromptTemplate } from './types';
import { DEFAULT_MODULE_WIRING_PROMPT } from './default';
import { DEEPSEEK_MODULE_WIRING_PROMPT } from './deepseek';

/**
 * Registry of AI model-specific prompt templates for module wiring operations
 */
export class ModuleWiringPromptRegistry {
  private static templates: Map<string, ModuleWiringPromptTemplate> = new Map([
    ['default', DEFAULT_MODULE_WIRING_PROMPT],
    ['deepseek', DEEPSEEK_MODULE_WIRING_PROMPT],
    ['claude', DEFAULT_MODULE_WIRING_PROMPT], // Claude works well with default
    ['gpt-4', DEFAULT_MODULE_WIRING_PROMPT],  // GPT-4 works well with default
    ['ollama', DEFAULT_MODULE_WIRING_PROMPT], // Ollama uses default
    ['cursor', DEFAULT_MODULE_WIRING_PROMPT], // Cursor uses default
    ['mock', DEFAULT_MODULE_WIRING_PROMPT],   // Mock for testing
  ]);

  /**
   * Get prompt template for specified AI provider
   * Falls back to default if provider not found
   */
  static getTemplate(aiProvider?: string): ModuleWiringPromptTemplate {
    const provider = (aiProvider || 'default').toLowerCase();
    return this.templates.get(provider) || DEFAULT_MODULE_WIRING_PROMPT;
  }

  /**
   * Register a custom prompt template
   */
  static registerTemplate(name: string, template: ModuleWiringPromptTemplate): void {
    this.templates.set(name.toLowerCase(), template);
  }

  /**
   * Get list of supported AI providers
   */
  static getSupportedProviders(): string[] {
    return Array.from(this.templates.keys());
  }
}

// Export all types and templates
export * from './types';
export { DEFAULT_MODULE_WIRING_PROMPT } from './default';
export { DEEPSEEK_MODULE_WIRING_PROMPT } from './deepseek';


