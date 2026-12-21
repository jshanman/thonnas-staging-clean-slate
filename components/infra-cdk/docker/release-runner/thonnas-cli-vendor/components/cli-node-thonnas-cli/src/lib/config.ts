/**
 * CLI Configuration
 * 
 * Central configuration for the Thonnas CLI, including paths, defaults, and settings.
 */

export const CLI_CONFIG = {
  /**
   * Standard locations for module wiring guides (in order of precedence)
   */
  WIRING_GUIDE_PATHS: [
    'docs/module-wiring-guide.md',
    'prd/module-wiring-guide.md',
    '.thonnas/module-wiring-guide.md',
  ],

  /**
   * Markdown section headers in wiring guides (exact strings; validation errors cite these).
   */
  WIRING_GUIDE_SECTIONS: {
    WIRING: '## Wiring Examples',
    UNWIRING: '## Unwiring Examples',
    INPUT: '#### Input',
    OUTPUT: '#### Output',
    SYMBOLS: '#### Symbols',
    EXPLANATION: '#### What Changed',
  },

  /**
   * Default AI provider for module wiring extraction
   */
  DEFAULT_AI_PROVIDER: 'cursor',

  /**
   * Ollama configuration
   */
  OLLAMA: {
    BASE_URL: 'http://localhost:11434',
    DEFAULT_MODEL: 'codellama:7b',
    /** Module removal / codegen often exceeds 30s on local models */
    TIMEOUT_MS: 180000, // 3 minutes
  },

  /**
   * AI confidence thresholds
   */
  AI_CONFIDENCE: {
    MINIMUM: 0.5,
    WARNING_THRESHOLD: 0.7,
  },

  /**
   * Package creation defaults
   */
  PACKAGE: {
    DEFAULT_OUTPUT_DIR: '.thonnas/packages',
    DEFAULT_VERSION: '1.0.0',
  },
} as const;


