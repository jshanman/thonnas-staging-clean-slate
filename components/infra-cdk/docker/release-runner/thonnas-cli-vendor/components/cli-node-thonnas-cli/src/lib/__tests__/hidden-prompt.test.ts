import { PassThrough } from 'node:stream';
import { readHiddenLine, readStdinValue } from '../hidden-prompt';

describe('readHiddenLine', () => {
  const make = () => {
    const input = new PassThrough() as PassThrough & { isTTY?: boolean };
    const output = new PassThrough();
    const written: string[] = [];
    output.on('data', (b: Buffer) => written.push(b.toString()));
    return { input, output, written };
  };

  it('returns the typed text, honours backspace, and never echoes what was typed', async () => {
    const { input, output, written } = make();
    const p = readHiddenLine('Value: ', { input, output });
    input.write('abc');
    input.write('\u007fd\r');
    expect(await p).toBe('abd');
    const echoed = written.join('');
    expect(echoed).toContain('Value: ');
    expect(echoed).not.toMatch(/abc|abd/);
  });

  it('aborts on Ctrl-C', async () => {
    const { input, output } = make();
    const p = readHiddenLine('Value: ', { input, output });
    input.write('ab\u0003');
    await expect(p).rejects.toThrow(/Aborted/);
  });

  it('ends at end of input when piped without a newline', async () => {
    const { input, output } = make();
    const p = readHiddenLine('Value: ', { input, output });
    input.end('piped');
    expect(await p).toBe('piped');
  });

  it('uses raw mode on a TTY and restores it', async () => {
    const { input, output } = make();
    const calls: boolean[] = [];
    Object.assign(input, { isTTY: true, setRawMode: (m: boolean) => calls.push(m) });
    const p = readHiddenLine('Value: ', { input, output });
    input.write('x\n');
    await p;
    expect(calls).toEqual([true, false]);
  });
});

describe('readStdinValue', () => {
  const feed = (text: string) => {
    const s = new PassThrough();
    s.end(text);
    return s;
  };
  it('strips exactly one trailing LF or CRLF', async () => {
    expect(await readStdinValue(feed('secret\n'))).toBe('secret');
    expect(await readStdinValue(feed('secret\r\n'))).toBe('secret');
    expect(await readStdinValue(feed('secret\n\n'))).toBe('secret\n');
    expect(await readStdinValue(feed('a\nb'))).toBe('a\nb');
  });
});

