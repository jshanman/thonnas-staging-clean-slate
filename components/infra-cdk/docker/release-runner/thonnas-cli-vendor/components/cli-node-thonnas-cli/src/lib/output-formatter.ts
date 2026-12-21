/**
 * Output formatter for text and JSON modes
 */

import chalk from 'chalk';
import { Environment } from './environment';

interface OutputOptions {
  json?: boolean;
}

export interface OutputFormatterCliOptions {
  json?: boolean;
  quiet?: boolean;
}

class OutputFormatterClass {
  private jsonMode: boolean = false;
  private quietMode: boolean = false;
  private colorsEnabled: boolean = true;

  constructor() {
    this.colorsEnabled = Environment.supportsColor();
  }

  /**
   * Set output format options
   */
  setFormat(options: OutputOptions): void {
    if (options.json !== undefined) {
      this.jsonMode = options.json;
      if (this.jsonMode) {
        this.colorsEnabled = false;
      }
    }
  }

  /**
   * Set CLI mode from global options. When json is true, all output methods no-op so only
   * the command emits a single JSON block (L-64). When quiet is true, success/info/warning no-op.
   * @intent Always set both flags explicitly (undefined treated as false), matching
   * Logger.setCliOptions's unconditional-set convention — a conditional "only update when
   * defined" guard here left jsonMode/quietMode stuck at whatever a PREVIOUS CommandBase
   * instance in the same process last set, whenever a later command omits the option (e.g.
   * doesn't pass --json at all). Found via a real test: constructing a JourneysImpactCommand
   * with json:true, then another without json at all in the same process, leaked the first
   * command's jsonMode into the second — the same global-singleton-leak category as Phase 3
   * learnings L-9, just via sequential independent commands rather than nested composition.
   */
  setCliOptions(opts: OutputFormatterCliOptions): void {
    this.jsonMode = opts.json === true;
    if (this.jsonMode) this.colorsEnabled = false;
    this.quietMode = opts.quiet === true;
  }

  /**
   * Check if in JSON mode
   */
  isJsonMode(): boolean {
    return this.jsonMode;
  }

  /**
   * Output a success message. When jsonMode, output single JSON object (for commands that use this for --json). No-op when quietMode.
   */
  success(message: string, data?: any): void {
    if (this.quietMode) return;
    if (this.jsonMode) {
      console.log(JSON.stringify({ status: 'success', message, ...(data && { data }) }));
      return;
    }
    const formatted = this.colorsEnabled 
      ? chalk.green(`✓ ${message}`) 
      : `✓ ${message}`;
    console.log(formatted);
    if (data) console.log(data);
  }

  /**
   * Output an error message. In jsonMode emits single JSON to stderr (command contract).
   */
  error(message: string, error?: Error): void {
    if (this.jsonMode) {
      const payload: Record<string, unknown> = { status: 'error', message };
      if (error) {
        payload.error = error.message;
        if (process.env.DEBUG && error.stack) payload.stack = error.stack;
      }
      console.error(JSON.stringify(payload));
      return;
    }
    const formatted = this.colorsEnabled 
      ? chalk.red(`❌ ${message}`) 
      : `❌ ${message}`;
    console.error(formatted);
    if (error) {
      console.error(this.colorsEnabled ? chalk.red(error.message) : error.message);
      if (process.env.DEBUG && error.stack) {
        console.error(this.colorsEnabled ? chalk.dim(error.stack) : error.stack);
      }
    }
  }

  /**
   * Output an info message. In jsonMode emits single JSON (command contract).
   */
  info(message: string, data?: any): void {
    if (this.quietMode) return;
    if (this.jsonMode) {
      console.log(JSON.stringify({ status: 'info', message, ...(data !== undefined && { data }) }));
      return;
    }
    console.log(message);
    if (data) console.log(data);
  }

  /**
   * Output a warning message. In jsonMode emits single JSON (command contract).
   */
  warning(message: string, data?: any): void {
    if (this.quietMode) return;
    if (this.jsonMode) {
      console.log(JSON.stringify({ status: 'warning', message, ...(data !== undefined && { data }) }));
      return;
    }
    const formatted = this.colorsEnabled 
      ? chalk.yellow(`⚠️  ${message}`) 
      : `⚠️  ${message}`;
    console.log(formatted);
    if (data) console.log(data);
  }

  /**
   * Output structured data. In jsonMode emits single JSON line (command contract).
   */
  data(data: any): void {
    if (this.jsonMode) {
      console.log(JSON.stringify(data));
      return;
    }
    if (typeof data === 'object') {
      console.log(JSON.stringify(data, null, 2));
    } else {
      console.log(data);
    }
  }
}

// Export singleton instance
export const OutputFormatter = new OutputFormatterClass();


