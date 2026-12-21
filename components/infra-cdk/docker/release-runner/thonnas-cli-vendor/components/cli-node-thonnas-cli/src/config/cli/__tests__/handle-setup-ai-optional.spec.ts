import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from '@jest/globals';
import { handleSetup } from '../handlers';

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

describe('handleSetup optional AI secrets', () => {
  it('skips optional CURSOR_API_KEY in non-interactive mode', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-setup-ai-'));
    await writeJson(path.join(root, 'components', 'ai-llm-cursor-cli', 'thonnas-package.json'), {
      name: '@thonnas/ai-llm-cursor-cli',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        key: 'ai-llm-cursor-cli',
        component_type: 'ai-llm',
      },
    });
    await writeJson(path.join(root, 'components', 'ai-llm-cursor-cli', 'thonnas-secrets.json'), {
      imports: [],
      exports: [],
      internal: [
        {
          name: 'CURSOR_API_KEY',
          sourceType: 'user-provided',
          required: false,
        },
      ],
    });

    const result = await handleSetup({
      projectRoot: root,
      environments: ['development'],
      nonInteractive: true,
      skipResolve: true,
    });

    expect(result.success).toBe(true);
  });
});

