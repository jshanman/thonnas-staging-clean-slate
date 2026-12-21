/**
 * T-2.39: install reads --force, -y/--yes, --dry-run and --json through optsWithGlobals() (the
 * program-level options swallow same-named subcommand options), and the help states that --yes
 * never approves over-budget spend (AC-40.6).
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import { readInstallGlobalFlags } from '../install';

function buildProgram(onInstall: (flags: ReturnType<typeof readInstallGlobalFlags>) => void): Command {
  const program = new Command();
  program.exitOverride();
  program.option('-y, --yes').option('--force').option('--dry-run').option('--json');
  program.command('install [packages...]').action((_packages: string[], _opts: unknown, command: Command) => {
    onInstall(readInstallGlobalFlags(command));
  });
  return program;
}

describe('readInstallGlobalFlags', () => {
  it.each([
    [['install', '--yes'], { yes: true }],
    [['install', '-y', '--dry-run'], { yes: true, dryRun: true }],
    [['--json', 'install', '--force'], { json: true, force: true }],
    [['install', '@v/p', '--dry-run', '--json'], { dryRun: true, json: true }],
  ])('%j reaches the install command', async (argv, expected) => {
    const seen: unknown[] = [];
    await buildProgram((f) => seen.push(f)).parseAsync(argv, { from: 'user' });
    expect(seen[0]).toMatchObject(expected);
  });

  it('leaves flags unset when not given', async () => {
    const seen: any[] = [];
    await buildProgram((f) => seen.push(f)).parseAsync(['install'], { from: 'user' });
    expect(seen[0].yes).toBeFalsy();
    expect(seen[0].dryRun).toBeFalsy();
  });
});

describe('install help', () => {
  it('says --yes never approves over-budget spend and documents the pending exit code', () => {
    const bin = fs.readFileSync(path.join(__dirname, '..', '..', 'bin', 'thonnas.ts'), 'utf8');
    expect(bin).toContain('--yes NEVER approves over-budget spend');
    expect(bin).toContain('3 payment pending');
  });
});

