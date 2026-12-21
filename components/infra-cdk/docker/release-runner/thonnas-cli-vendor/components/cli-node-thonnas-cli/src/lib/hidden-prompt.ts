import type { Readable, Writable } from 'node:stream';

// @intent Read a secret without echo and without putting it in argv or shell history (AC-5.2); the value is only ever returned, never logged

export interface HiddenPromptStreams {
  input?: Readable & { isTTY?: boolean; setRawMode?: (mode: boolean) => unknown };
  output?: Writable;
}

// @intent Prompt on the terminal with echo off; Enter ends, backspace edits, Ctrl-C aborts and restores the terminal
export function readHiddenLine(promptText: string, streams: HiddenPromptStreams = {}): Promise<string> {
  const input = streams.input ?? (process.stdin as HiddenPromptStreams['input'])!;
  const output = streams.output ?? process.stderr;
  return new Promise<string>((resolve, reject) => {
    let buffer = '';
    const wasRaw = Boolean((input as { isRaw?: boolean }).isRaw);
    const cleanup = (): void => {
      input.off('data', onData);
      input.off('error', onError);
      input.off('end', onEnd);
      if (typeof input.setRawMode === 'function' && input.isTTY) input.setRawMode(wasRaw);
      input.pause();
      output.write('\n');
    };
    const onError = (err: Error): void => {
      cleanup();
      reject(err);
    };
    const onEnd = (): void => {
      cleanup();
      resolve(buffer);
    };
    const onData = (chunk: Buffer | string): void => {
      for (const ch of chunk.toString('utf8')) {
        if (ch === '\u0003') {
          cleanup();
          reject(new Error('Aborted.'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          resolve(buffer);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          buffer = buffer.slice(0, -1);
          continue;
        }
        if (ch >= ' ') buffer += ch;
      }
    };
    output.write(promptText);
    if (typeof input.setRawMode === 'function' && input.isTTY) input.setRawMode(true);
    input.on('data', onData);
    input.on('error', onError);
    input.on('end', onEnd);
    input.resume();
  });
}

// @intent Read the whole of stdin as the value; one trailing newline (LF or CRLF, as Windows PowerShell pipes add) is not part of it
export async function readStdinValue(input: Readable = process.stdin): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of input) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

