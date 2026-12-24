import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { PromptInputError, resolvePromptText } from '../prompt-input';

describe('resolvePromptText', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-prompt-input-'));
  });
  afterEach(() => fs.removeSync(root));

  it('prefers inline over everything', async () => {
    const text = await resolvePromptText({
      inline: 'inline-text',
      prompt: 'flag-text',
      readStdin: async () => 'stdin-text',
    });
    expect(text).toBe('inline-text');
  });

  it('uses --prompt when no inline', async () => {
    const text = await resolvePromptText({ prompt: 'flag-text', readStdin: async () => 'stdin' });
    expect(text).toBe('flag-text');
  });

  it('reads --input file when no inline/--prompt', async () => {
    const file = path.join(root, 'p.txt');
    await fs.writeFile(file, 'from file');
    const text = await resolvePromptText({ inputFile: file, readStdin: async () => 'stdin' });
    expect(text).toBe('from file');
  });

  it('throws when --input file is missing', async () => {
    await expect(
      resolvePromptText({ inputFile: path.join(root, 'nope.txt') }),
    ).rejects.toBeInstanceOf(PromptInputError);
  });

  it('falls back to stdin last', async () => {
    const text = await resolvePromptText({ readStdin: async () => 'stdin-text' });
    expect(text).toBe('stdin-text');
  });

  it('throws when nothing resolves', async () => {
    await expect(resolvePromptText({ readStdin: async () => '' })).rejects.toThrow(/No prompt provided/);
  });
});

