import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectDeclaredManagedKinds } from './release-runner-commands';

function writeComponent(projectRoot: string, name: string, infra: unknown): void {
  const dir = path.join(projectRoot, 'components', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'thonnas-infra.json'), JSON.stringify(infra));
}

describe('detectDeclaredManagedKinds', () => {
  it('returns empty when no component declares a project at all', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-commands-'));
    expect(detectDeclaredManagedKinds(dir, 'staging').size).toBe(0);
  });

  it('returns empty when a component has relational but no release/seed/rollback command', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-commands-'));
    writeComponent(dir, 'dbt-postgres', {
      staging: { strategies: { relational: { key: 'infra.db.relational', extras: { engine: 'postgres' } } } },
    });
    expect(detectDeclaredManagedKinds(dir, 'staging').size).toBe(0);
  });

  it('detects relational when releaseCommand is declared under extras', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-commands-'));
    writeComponent(dir, 'dbt-postgres', {
      staging: {
        strategies: {
          relational: { key: 'infra.db.relational', extras: { releaseCommand: 'thonnas db-migrate up --db dbt-postgres' } },
        },
      },
    });
    const kinds = detectDeclaredManagedKinds(dir, 'staging');
    expect(kinds.has('relational')).toBe(true);
    expect(kinds.has('document')).toBe(false);
  });

  it('does not detect a command declared as a top-level sibling of key (must be nested under extras)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-commands-'));
    writeComponent(dir, 'dbt-postgres', {
      staging: { strategies: { relational: { key: 'infra.db.relational', releaseCommand: 'thonnas db-migrate up' } } },
    });
    expect(detectDeclaredManagedKinds(dir, 'staging').size).toBe(0);
  });

  it('detects document and cache independently across different components', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-commands-'));
    writeComponent(dir, 'dbt-mongo', {
      staging: { strategies: { document: { key: 'infra.db.document', extras: { seedCommand: 'thonnas db-migrate seed --db dbt-mongo' } } } },
    });
    writeComponent(dir, 'cache-redis', {
      staging: { strategies: { cache: { key: 'infra.cache.keyvalue', extras: { rollbackCommand: 'echo rollback' } } } },
    });
    const kinds = detectDeclaredManagedKinds(dir, 'staging');
    expect(kinds.has('document')).toBe(true);
    expect(kinds.has('cache')).toBe(true);
    expect(kinds.has('relational')).toBe(false);
  });

  it('checks the default block too, not just the named env block', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-commands-'));
    writeComponent(dir, 'dbt-postgres', {
      default: { strategies: { relational: { key: 'infra.db.relational', extras: { releaseCommand: 'thonnas db-migrate up' } } } },
    });
    expect(detectDeclaredManagedKinds(dir, 'staging').has('relational')).toBe(true);
  });
});

