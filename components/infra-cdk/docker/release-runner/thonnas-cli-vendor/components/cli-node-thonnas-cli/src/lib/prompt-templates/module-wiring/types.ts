/**
 * AI prompt template for module wiring operations
 */
export interface ModuleWiringPromptTemplate {
  /**
   * System prompt that sets context for the AI
   */
  system: string;

  /**
   * User prompt generator function
   * @param params Parameters for generating the user prompt
   */
  user: (params: ModuleWiringPromptParams) => string;

  /**
   * Optional few-shot examples to guide the AI
   */
  examples?: ModuleWiringExample[];
}

/**
 * Parameters for generating module wiring prompts
 */
export interface ModuleWiringPromptParams {
  /** Programming language of the wiring file */
  language: string;

  /** Framework (e.g., nestjs, gin, express) */
  framework?: string;

  /** Module name to extract (e.g., tm-auth, tm-health) */
  moduleName: string;

  /** Full content of the wiring file */
  wiringFileContent: string;

  /** Path to the wiring file (for context) */
  wiringFilePath: string;

  /** Optional: Component's module wiring guide content */
  wiringGuide?: string;
}

/**
 * Example of module wiring extraction for few-shot learning
 */
export interface ModuleWiringExample {
  language: string;
  framework: string;
  moduleName: string;
  beforeWiring: string;
  afterWiring: string;
  explanation: string;
}

/**
 * Result from AI module wiring extraction
 */
export interface ModuleWiringExtractionResult {
  /** Extracted patch content that adds the module to wiring */
  patchContent: string;

  /** Original wiring file content (for validation) */
  originalContent: string;

  /** File content with module added (for diff generation) */
  contentWithModule: string;

  /** Confidence level (0-1) */
  confidence: number;

  /** Any warnings or notes from the AI */
  notes?: string[];
}


