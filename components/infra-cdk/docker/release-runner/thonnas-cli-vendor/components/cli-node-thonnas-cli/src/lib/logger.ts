/**
 * Logger system with level-based filtering and color support
 * @usecase CLI@1.0.0 [uc-cli-logging]
 * @action log
 */

import chalk from 'chalk';

export enum LogLevel {
  ERROR = 0,
  WARN = 1,
  INFO = 2,
  VERBOSE = 3,
  DEBUG = 4,
}

export interface LoggerCliOptions {
  json?: boolean;
  quiet?: boolean;
}

class LoggerClass {
  private currentLevel: LogLevel = LogLevel.INFO;
  private colorsEnabled: boolean = true;
  /** @intent When true, suppress all text output so only command-emitted JSON is shown (L-64) */
  private jsonMode: boolean = false;
  /** @intent When true, suppress info/success/verbose/debug (errors only) */
  private quietMode: boolean = false;

  constructor() {
    // Respect NO_COLOR environment variable
    if (process.env.NO_COLOR) {
      this.colorsEnabled = false;
    }
  }

  /**
   * Set CLI output mode from global options. When json is true, all methods no-op (no text).
   * When quiet is true, info/success/verbose/debug no-op.
   */
  setCliOptions(opts: LoggerCliOptions): void {
    this.jsonMode = opts.json === true;
    this.quietMode = opts.quiet === true;
  }

  /**
   * Set the current log level
   */
  setLevel(level: LogLevel): void {
    this.currentLevel = level;
  }

  /**
   * Get the current log level
   */
  getLevel(): LogLevel {
    return this.currentLevel;
  }

  /**
   * Enable or disable colors
   */
  setColors(enabled: boolean): void {
    this.colorsEnabled = enabled;
  }

  /**
   * Log an error message. No-op when jsonMode (command emits JSON only).
   */
  error(message: string): void {
    if (this.jsonMode) return;
    if (this.currentLevel >= LogLevel.ERROR) {
      const formatted = this.colorsEnabled 
        ? chalk.red(`❌ ERROR: ${message}`) 
        : `ERROR: ${message}`;
      console.error(formatted);
    }
  }

  /**
   * Log a warning message. No-op when jsonMode or quietMode.
   */
  warn(message: string): void {
    if (this.jsonMode || this.quietMode) return;
    if (this.currentLevel >= LogLevel.WARN) {
      const formatted = this.colorsEnabled 
        ? chalk.yellow(`⚠️  WARN: ${message}`) 
        : `WARN: ${message}`;
      console.warn(formatted);
    }
  }

  /**
   * Log an info message. No-op when jsonMode or quietMode (L-64 JSON purity).
   */
  info(message: string): void {
    if (this.jsonMode || this.quietMode) return;
    if (this.currentLevel >= LogLevel.INFO) {
      const formatted = this.colorsEnabled 
        ? chalk.cyan(`ℹ️  ${message}`) 
        : message;
      console.log(formatted);
    }
  }

  /**
   * Log required user-facing info even under --quiet (install preview, doctor fixes).
   * Still no-op under --json for machine-readable purity.
   */
  important(message: string): void {
    if (this.jsonMode) return;
    if (this.currentLevel >= LogLevel.INFO) {
      const formatted = this.colorsEnabled
        ? chalk.cyan(`ℹ️  ${message}`)
        : message;
      console.log(formatted);
    }
  }

  /**
   * Log a success message. No-op when jsonMode or quietMode.
   */
  success(message: string): void {
    if (this.jsonMode || this.quietMode) return;
    if (this.currentLevel >= LogLevel.INFO) {
      const formatted = this.colorsEnabled 
        ? chalk.green(`✓ ${message}`) 
        : `✓ ${message}`;
      console.log(formatted);
    }
  }

  /**
   * Log a verbose message. No-op when jsonMode or quietMode.
   */
  verbose(message: string): void {
    if (this.jsonMode || this.quietMode) return;
    if (this.currentLevel >= LogLevel.VERBOSE) {
      const formatted = this.colorsEnabled 
        ? chalk.gray(`[VERBOSE] ${message}`) 
        : `[VERBOSE] ${message}`;
      console.log(formatted);
    }
  }

  /**
   * Log a debug message. No-op when jsonMode or quietMode.
   */
  debug(message: string, data?: any): void {
    if (this.jsonMode || this.quietMode) return;
    if (this.currentLevel >= LogLevel.DEBUG) {
      const formatted = this.colorsEnabled 
        ? chalk.dim(`[DEBUG] ${message}`) 
        : `[DEBUG] ${message}`;
      console.log(formatted);
      
      if (data !== undefined) {
        const dataStr = typeof data === 'object' 
          ? JSON.stringify(data, null, 2) 
          : String(data);
        const dataFormatted = this.colorsEnabled 
          ? chalk.dim(dataStr) 
          : dataStr;
        console.log(dataFormatted);
      }
    }
  }
}

// Export singleton instance
export const Logger = new LoggerClass();


