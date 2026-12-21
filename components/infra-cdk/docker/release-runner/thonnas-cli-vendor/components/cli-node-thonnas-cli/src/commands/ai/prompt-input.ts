/**
 * `thonnas ai prompt` — prompt-text resolution
 *
 * Resolves the prompt text by precedence: inline positional > `--prompt` >
 * `--input` (file contents) > stdin. Keeps the source resolution pure + testable;
 * `readStdin` is injected so tests need no real pipe.
 */

import * as fs from 'fs-extra';

/** Thrown when no prompt text could be resolved from any source. */
export class PromptInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PromptInputError';
  }
}

export interface ResolvePromptTextArgs {
  /** Positional inline prompt text. */
  inline?: string;
  /** `--prompt <text>`. */
  prompt?: string;
  /** `--input <file>` path; file contents become the prompt. */
  inputFile?: string;
  /** Lazy stdin reader; only invoked when no other source resolves. */
  readStdin?: () => Promise<string>;
}

// @intent Resolve prompt text by precedence inline > --prompt > --input > stdin
export async function resolvePromptText(args: ResolvePromptTextArgs): Promise<string> {
  const inline = args.inline?.trim();
  if (inline) return inline;

  const flag = args.prompt?.trim();
  if (flag) return flag;

  if (args.inputFile) {
    if (!(await fs.pathExists(args.inputFile))) {
      throw new PromptInputError(`--input file not found: ${args.inputFile}`);
    }
    const text = (await fs.readFile(args.inputFile, 'utf-8')).trim();
    if (text) return text;
  }

  if (args.readStdin) {
    const stdin = (await args.readStdin()).trim();
    if (stdin) return stdin;
  }

  throw new PromptInputError(
    'No prompt provided. Pass it inline, via --prompt, via --input <file>, or piped to stdin.',
  );
}

// @intent Read piped stdin; resolve '' when attached to a TTY
export async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  return await new Promise<string>((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(data));
  });
}

