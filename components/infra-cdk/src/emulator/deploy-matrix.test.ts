import { describe, expect, it } from '@jest/globals';
import { formatMatrixTable, type MatrixReport } from './matrix-report';

describe('deploy-matrix module', () => {
  it('can be imported without side effects (no process exit, no emulator calls)', async () => {
    const module = await import('./deploy-matrix');
    expect(typeof module.runMatrix).toBe('function');
    expect(module.DEFAULT_OUT_DIR).toMatch(/generated[\\/]emulator$/);
  });

  it('keeps the table the matrix command prints unchanged', () => {
    const report: MatrixReport = {
      generatedAt: '2026-11-13T00:00:00.000Z',
      endpoint: 'https://127.0.0.1:9297',
      families: [
        { name: 'network', status: 'pass', firstDeploy: 'success', secondDeploy: 'no-changes', failure: null, secretsConfirmed: null, resourceTypes: ['AWS::EC2::VPC'] },
        { name: 'rds', status: 'not-attempted', firstDeploy: 'skipped', secondDeploy: 'skipped', failure: null, secretsConfirmed: null, note: 'not attempted (US-6: x)' },
      ],
    };
    expect(formatMatrixTable(report)).toBe(
      [
        'family   status                first deploy  second deploy  detail',
        'network  pass                  success       no-changes',
        'rds      not attempted (US-6)  skipped       skipped        not attempted (US-6: x)',
      ].join('\n'),
    );
  });
});

