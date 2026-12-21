/**
 * Non-interactive mode tests — JSON output purity and --quiet (T-8.8, T-8.9, AC-AI-1.2, AC-AI-1.5)
 */

jest.mock('../../lib/git-validator', () => ({ GitValidator: { ensureValidInitLocation: jest.fn() } }));
jest.mock('../../lib/lock-manager');
jest.mock('../../lib/template-loader');
jest.mock('fs-extra');

import * as fs from 'fs-extra';
import * as path from 'path';
import { InitCommand } from '../init';
import { CommandBase } from '../../lib/command-base';

jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);

const mockTemplate = {
  name: 'test-template',
  dependencies: { '@thonnas/api-nest': '^1.0.0' },
};

beforeEach(() => {
  jest.clearAllMocks();
  (fs.pathExists as unknown as jest.Mock).mockResolvedValue(false);
  (fs.writeJson as unknown as jest.Mock).mockResolvedValue(undefined);
  (fs.ensureDir as unknown as jest.Mock).mockResolvedValue(undefined);
  (fs.readFile as unknown as jest.Mock).mockResolvedValue('');
  (fs.writeFile as unknown as jest.Mock).mockResolvedValue(undefined);
  (fs.readJson as unknown as jest.Mock).mockResolvedValue({});
  const { TemplateLoader } = require('../../lib/template-loader');
  TemplateLoader.loadTemplate = jest.fn().mockResolvedValue(mockTemplate);
  TemplateLoader.parseTemplate = jest.fn().mockImplementation((t: string) => JSON.parse(t));
});

describe('InitCommand — --json output purity (AC-AI-1.2)', () => {
  it('produces exactly one JSON object on stdout when --json --yes', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation();

    const cmd = new InitCommand({
      json: true,
      yes: true,
      quiet: false,
      template: 'default',
      minimal: false,
    } as any);
    await cmd.execute();

    expect(logSpy).toHaveBeenCalledTimes(1);
    const output = logSpy.mock.calls[0][0];
    expect(typeof output).toBe('string');
    const parsed = JSON.parse(output);
    expect(parsed).toMatchObject({ ok: true, project: expect.any(String), template: 'default', dependencies: expect.any(Number), path: expect.any(String) });

    logSpy.mockRestore();
  });
});

describe('InitCommand — --quiet (AC-AI-1.5)', () => {
  it('suppresses info output when --quiet --yes', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation();

    const cmd = new InitCommand({
      json: false,
      yes: true,
      quiet: true,
      template: 'default',
      minimal: false,
    } as any);
    await cmd.execute();

    const infoLines = logSpy.mock.calls.filter(
      (call) => typeof call[0] === 'string' && (call[0].includes('Initializing') || call[0].includes('Next steps') || call[0].includes('✓'))
    );
    expect(infoLines.length).toBe(0);

    logSpy.mockRestore();
  });
});

describe('InitCommand — .gitignore defaults', () => {
  function gitignorePath(): string {
    return path.join(process.cwd(), '.gitignore');
  }

  function getGitignoreWrite(): string {
    const call = (fs.writeFile as unknown as jest.Mock).mock.calls.find(
      ([target]) => target === gitignorePath(),
    );
    return call?.[1] as string;
  }

  async function runInit(overrides: Record<string, unknown> = {}): Promise<void> {
    const cmd = new InitCommand({
      json: false,
      yes: true,
      quiet: true,
      ni: true,
      template: 'default',
      minimal: false,
      ...overrides,
    } as any);
    await cmd.execute();
  }

  it('includes .thonnas/.thonnasrc on fresh init', async () => {
    await runInit();

    const gitignore = getGitignoreWrite();
    expect(gitignore).toContain('.thonnas/libs/');
    expect(gitignore).toContain('.thonnas/cache/');
    expect(gitignore).toContain('.thonnas/tmp/');
    expect(gitignore).toContain('.thonnas/.thonnasrc');
    expect(gitignore).toContain('**/.thonnas/backups/');
    expect(gitignore).toContain('**/.thonnas/transactions/');
    expect(gitignore).toContain('.agents/*');
    expect(gitignore).toContain('.thonnas/installed-packages.json');
    expect(gitignore).toContain('.thonnas/deployments/');
    expect(gitignore).toContain('.env.thonnas');
    expect(gitignore).toContain('**/.env.beta');
    expect(gitignore).toContain('**/.env.staging');
    expect(gitignore).toContain('**/.env.production');
    expect(gitignore).toContain('**/.env.development');
    expect(gitignore).toContain('**/.env.dev');
    expect(gitignore).toContain('!**/.env.example');
    expect(gitignore).toContain('!**/.env.template');
  });

  it('does not duplicate .thonnas/tmp when force rerun updates an existing project', async () => {
    (fs.pathExists as unknown as jest.Mock).mockImplementation(async (target: string) => {
      const normalized = target.replace(/\\/g, '/');
      return (
        normalized.endsWith('/thonnas-package.json') ||
        normalized.endsWith('/.thonnas/installed-packages.json') ||
        normalized.endsWith('/.gitignore')
      );
    });
    (fs.readFile as unknown as jest.Mock).mockResolvedValue(
      '# Thonnas CLI\n.thonnas/libs/\n.thonnas/cache/\n.thonnas/tmp/\n.thonnas/.thonnasrc\n',
    );

    await runInit({ force: true });

    const gitignoreWrites = (fs.writeFile as unknown as jest.Mock).mock.calls.filter(
      ([target]) => target === gitignorePath(),
    );
    expect(gitignoreWrites).toHaveLength(1);
    expect(gitignoreWrites[0][1].match(/\.thonnas\/tmp\//g)).toHaveLength(1);
    expect(gitignoreWrites[0][1].match(/\.thonnas\/\.thonnasrc/g)).toHaveLength(1);
  });

  it('preserves existing .gitignore content while adding Thonnas entries', async () => {
    (fs.pathExists as unknown as jest.Mock).mockImplementation(async (target: string) => (
      target === gitignorePath()
    ));
    (fs.readFile as unknown as jest.Mock).mockResolvedValue('node_modules/\n.env\n');

    await runInit();

    const gitignore = getGitignoreWrite();
    expect(gitignore.startsWith('node_modules/\n.env\n')).toBe(true);
    expect(gitignore).toContain('.thonnas/libs/');
    expect(gitignore).toContain('.thonnas/cache/');
    expect(gitignore).toContain('.thonnas/tmp/');
    expect(gitignore).toContain('.thonnas/.thonnasrc');
    expect(gitignore).toContain('**/.thonnas/backups/');
    expect(gitignore).toContain('**/.thonnas/transactions/');
    expect(gitignore).toContain('.agents/*');
  });
});

