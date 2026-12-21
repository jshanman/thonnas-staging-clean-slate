import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import {
  collectInfraBootstrapEntries,
  parseInfraBootstrapEntry,
  parseStrategyFilter,
  sortBootstrapEntries,
  unionApplyStrategies,
  type InfraBootstrapEntry,
} from '../infra-bootstrap';

describe('infra-bootstrap collector', () => {
  const infraFile = path.join('/tmp', 'pkg', 'thonnas-infra.json');

  it('parses infra.bootstrap extras and ignores alias keys', () => {
    const spec = {
      default: {
        strategies: {
          bootstrap: { key: 'bootstrap', extras: { command: 'echo alias', priority: 0 } },
          infraBootstrap: { key: 'infraBootstrap', extras: { command: 'echo camel', priority: 0 } },
          'infra.bootstrap': {
            key: 'infra.bootstrap',
            extras: {
              priority: 1,
              command: 'bash scripts/bootstrap.sh',
              applyStrategies: ['infra.identity.oidc'],
            },
          },
        },
      },
    };
    const entry = parseInfraBootstrapEntry(spec, 'beta', infraFile);
    expect(entry).toMatchObject({
      priority: 1,
      command: 'bash scripts/bootstrap.sh',
      applyStrategies: ['infra.identity.oidc'],
    });
  });

  it('overlays env extras onto default infra.bootstrap', () => {
    const spec = {
      default: {
        strategies: {
          'infra.bootstrap': {
            key: 'infra.bootstrap',
            extras: { priority: 0, command: 'echo default', applyStrategies: [] },
          },
        },
      },
      beta: {
        strategies: {
          'infra.bootstrap': {
            key: 'infra.bootstrap',
            extras: { command: 'echo beta' },
          },
        },
      },
    };
    const entry = parseInfraBootstrapEntry(spec, 'beta', infraFile);
    expect(entry?.command).toBe('echo beta');
    expect(entry?.priority).toBe(0);
  });

  it('sorts by priority then unions applyStrategies', () => {
    const entries: InfraBootstrapEntry[] = [
      {
        packageDir: 'b',
        infraFile: 'b/thonnas-infra.json',
        priority: 1,
        command: 'echo cicd',
        applyStrategies: ['infra.identity.oidc', 'infra.cdk'],
      },
      {
        packageDir: 'a',
        infraFile: 'a/thonnas-infra.json',
        priority: 0,
        command: 'echo cdk',
        applyStrategies: [],
      },
    ];
    const sorted = sortBootstrapEntries(entries);
    expect(sorted.map((e) => e.command)).toEqual(['echo cdk', 'echo cicd']);
    expect(unionApplyStrategies(sorted)).toEqual(['infra.identity.oidc', 'infra.cdk']);
  });

  it('parseStrategyFilter splits unique keys', () => {
    expect(parseStrategyFilter('infra.identity.oidc, infra.identity.oidc')).toEqual(['infra.identity.oidc']);
    expect(parseStrategyFilter('')).toBeUndefined();
  });

  it('collects bootstrap entries from nested packages and skips aliases', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'infra-bootstrap-'));
    const cdkDir = path.join(root, 'components', 'infra-cdk');
    const cicdDir = path.join(root, 'components', 'cicd-github-actions');
    await fs.mkdir(cdkDir, { recursive: true });
    await fs.mkdir(cicdDir, { recursive: true });
    await fs.writeFile(
      path.join(cdkDir, 'thonnas-infra.json'),
      JSON.stringify({
        default: {
          strategies: {
            'infra.bootstrap': {
              key: 'infra.bootstrap',
              extras: { priority: 0, command: 'bash scripts/cdk.sh' },
            },
          },
        },
      }),
    );
    await fs.writeFile(
      path.join(cicdDir, 'thonnas-infra.json'),
      JSON.stringify({
        default: {
          strategies: {
            bootstrap: { key: 'bootstrap', extras: { command: 'echo no', priority: -1 } },
            'infra.bootstrap': {
              key: 'infra.bootstrap',
              extras: {
                priority: 1,
                command: 'bash scripts/cicd.sh',
                applyStrategies: ['infra.identity.oidc'],
              },
            },
          },
        },
      }),
    );

    const collected = await collectInfraBootstrapEntries(root, 'beta');
    expect(collected.map((e) => e.command)).toEqual(['bash scripts/cdk.sh', 'bash scripts/cicd.sh']);
    expect(unionApplyStrategies(collected)).toEqual(['infra.identity.oidc']);
  });
});

