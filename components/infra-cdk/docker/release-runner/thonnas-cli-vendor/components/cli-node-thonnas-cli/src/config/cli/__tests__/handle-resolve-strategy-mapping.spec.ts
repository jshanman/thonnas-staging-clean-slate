/**
 * FEAT-011 Phase 3: handleResolve must fail closed when a committed
 * .thonnas/strategy-mapping.json resolution references a component that is
 * no longer installed (AC-3.3) -- and must never touch strategy-mapping.json
 * at all when there's nothing recorded, so it stays a no-op for every
 * project that hasn't hit FEAT-011's ambiguity path.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterEach } from '@jest/globals';
import { handleResolve } from '../handlers';

describe('handleResolve - strategy mapping fail-closed check', () => {
  let tmpDir: string | null = null;

  afterEach(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  const withProjectRoot = async (): Promise<string> => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'handle-resolve-strategy-mapping-'));
    await fs.writeFile(
      path.join(tmpDir, 'thonnas-package.json'),
      JSON.stringify({ name: 'test-project', version: '1.0.0' }, null, 2),
    );
    return tmpDir;
  };

  const writeStrategyMapping = async (root: string, resolvedTo: string) => {
    const dir = path.join(root, '.thonnas');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, 'strategy-mapping.json'),
      JSON.stringify(
        {
          schemaVersion: '1',
          resolutions: [
            {
              strategy: 'database.transactional.document',
              consumer: 'api-nest::orders',
              purpose: 'ORDERS_PRIMARY_DOCUMENT_DB',
              resolvedTo,
              candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
              resolvedBy: 'user',
              reasoning: 'test fixture',
              decidedAt: '2026-01-01T00:00:00Z',
            },
          ],
        },
        null,
        2,
      ),
    );
  };

  it('fails closed with a clear error when a resolvedTo component is no longer installed', async () => {
    const projectRoot = await withProjectRoot();
    // No components/ directory at all -- "dbt-mongo" is definitely not installed.
    await writeStrategyMapping(projectRoot, 'dbt-mongo');

    const result = await handleResolve({ projectRoot });

    expect(result.success).toBe(false);
    expect(result.message).toMatch(/no longer installed/i);
    expect(result.message).toMatch(/dbt-mongo/);
  });

  it('does not touch strategy-mapping.json logic at all when the file has no resolutions', async () => {
    const projectRoot = await withProjectRoot();
    await writeStrategyMapping(projectRoot, 'dbt-mongo');
    await fs.writeFile(
      path.join(projectRoot, '.thonnas', 'strategy-mapping.json'),
      JSON.stringify({ schemaVersion: '1', resolutions: [] }, null, 2),
    );

    const result = await handleResolve({ projectRoot });

    // With no components/ dir and no strategy resolutions recorded, the fail-closed
    // check is skipped entirely and resolution proceeds to whatever the rest of
    // resolveProject does for an empty project (may itself succeed or fail for
    // unrelated reasons, but never on the strategy-mapping message).
    expect(result.message ?? '').not.toMatch(/no longer installed/i);
  });
});

