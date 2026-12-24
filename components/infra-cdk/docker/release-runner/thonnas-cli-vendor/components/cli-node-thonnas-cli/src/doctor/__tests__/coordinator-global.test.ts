/**
 * Doctor wiring of the machine-wide report (FEAT-017 Phase 5, AC-7.1): the optional `global` field, its effect on the
 * summary and exit status, and how the formatters print it.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { DoctorCoordinator } from '../coordinator';
import { TerminalFormatter } from '../formatters/terminal';
import { JsonFormatter } from '../formatters/json';
import type { DoctorResult } from '../types';
import * as globalDoctor from '../../lib/ai-sync/global-doctor';
import type { GlobalDoctorReport } from '../../lib/ai-sync/global-doctor';

const baseReport = (over: Partial<GlobalDoctorReport> = {}): GlobalDoctorReport => ({
  root: '/home/u',
  libs: [{ key: 'fx', version: '1.0.0' }],
  manifest: { status: 'ok', path: '/home/u/.thonnas/global-sync-manifest.json', lastRun: '2026-11-27T10:00:00.000Z' },
  outputs: [],
  outOfDate: { checked: true, files: [] },
  backups: [],
  hints: [],
  warnings: [],
  failed: false,
  ...over,
});

describe('doctor global section wiring', () => {
  let tmp: string;
  let logs: string[];

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-doctor-global-'));
    logs = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.join(' '));
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.remove(tmp);
  });

  const run = async (options: Record<string, unknown> = {}) =>
    new DoctorCoordinator({
      rootPath: tmp,
      exclude: [],
      fix: false,
      interactive: false,
      verbose: false,
      concurrent: 2,
      json: true,
      ...options,
    }).run();

  it('adds no global field and leaves the summary alone when there is nothing global', async () => {
    jest.spyOn(globalDoctor, 'collectGlobalDoctorReport').mockResolvedValue(null);

    const result = await run();

    expect(result.global).toBeUndefined();
    expect(JSON.parse(logs.join('\n'))).not.toHaveProperty('global');
  });

  it('adds the report as the global field and keeps warnings out of the summary', async () => {
    const report = baseReport({ outputs: [{ path: '.claude/commands/a.md', tool: 'claude', feature: 'commands', state: 'missing' }] });
    jest.spyOn(globalDoctor, 'collectGlobalDoctorReport').mockResolvedValue(report);
    const before = await (async () => {
      jest.spyOn(globalDoctor, 'collectGlobalDoctorReport').mockResolvedValueOnce(null);
      return (await run()).summary;
    })();
    logs.length = 0;

    const result = await run();

    expect(result.global).toEqual(report);
    expect(result.summary).toEqual(before);
    expect(JSON.parse(logs.join('\n')).global.outputs[0].state).toBe('missing');
  });

  it('makes an unreadable manifest a failed check: summary status fail and one more failed', async () => {
    const spy = jest.spyOn(globalDoctor, 'collectGlobalDoctorReport');
    spy.mockResolvedValueOnce(null);
    const before = (await run()).summary;
    spy.mockResolvedValue(baseReport({ failed: true, manifest: { status: 'untrusted', path: 'p', reason: 'unreadable' } }));

    const result = await run();

    expect(result.summary.status).toBe('fail');
    expect(result.summary.failed).toBe(before.failed + 1);
  });

  it('does not collect a global section for a scoped run and passes the detected project root otherwise', async () => {
    const spy = jest.spyOn(globalDoctor, 'collectGlobalDoctorReport').mockResolvedValue(null);

    await run({ components: ['api'] });
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ scoped: true }));

    await run();
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ scoped: false, checkOutOfDate: true }));

    await run({ globalCheck: false });
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ checkOutOfDate: false }));
  });

  describe('terminal output', () => {
    const format = (report: GlobalDoctorReport) => {
      const result = { timestamp: 't', version: '1.0.0', summary: { passed: 1, failed: 0, warnings: 0, skipped: 0, status: 'pass' }, excluded: [], checks: [], global: report } as DoctorResult;
      logs.length = 0;
      new TerminalFormatter().format(result);
      return logs.join('\n');
    };

    it('prints one line when all global outputs match', () => {
      const out = format(baseReport());
      expect(out).toMatch(/Global \(machine-wide\): fx@1\.0\.0; all global outputs match/);
    });

    it('prints the findings, the manifest line, backups and hints when something is off', () => {
      const out = format(
        baseReport({
          outputs: [
            { path: '.claude/commands/a.md', tool: 'claude', feature: 'commands', sourceLib: 'fx', state: 'edited' },
            { path: '.claude/commands/b.md', tool: 'claude', feature: 'commands', sourceLib: 'fx', state: 'ok' },
          ],
          backups: [{ name: '20261103T100000000-2', files: 2 }],
          hints: ['Run `thonnas ai sync` to write missing, out-of-date or new global outputs.'],
        }),
      );
      expect(out).toMatch(/a\.md: edited/);
      expect(out).not.toMatch(/b\.md/);
      expect(out).toMatch(/Manifest: ok/);
      expect(out).toMatch(/20261103T100000000-2 \(2\)/);
      expect(out).toMatch(/thonnas ai sync/);
    });

    it('prints the reason the out-of-date check was skipped', () => {
      const out = format(baseReport({ outOfDate: { checked: false, files: [], reason: 'rulesync could not run' }, warnings: ['x'] }));
      expect(out).toMatch(/Out-of-date check skipped: rulesync could not run/);
    });
  });

  it('prints no global section for a result without one', () => {
    logs.length = 0;
    new JsonFormatter().format({ timestamp: 't', version: '1.0.0', summary: { passed: 0, failed: 0, warnings: 0, skipped: 0, status: 'pass' }, excluded: [], checks: [] });
    expect(logs.join('\n')).not.toMatch(/global/);
  });
});

