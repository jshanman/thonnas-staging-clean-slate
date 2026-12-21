import * as path from 'path';
import {
  buildInstallSpawnArgs,
  formatInstallPreview,
  formatPostInstallPathRefreshMessage,
  knownLocalBinDirs,
  normalizeInstallPlatform,
  prependKnownLocalBinsToPath,
  probeHttpService,
  probePathCommand,
  resolveInstallSpec,
  runPrerequisiteInstall,
} from '../init-prerequisite-install';
import type { AiProviderPrerequisiteSpec } from '../manifest-types';

describe('init-prerequisite-install', () => {
  const prerequisite: AiProviderPrerequisiteSpec = {
    kind: 'path_command',
    command: 'cursor-agent',
    auto_install: true,
    docs_url: 'https://example.com',
    setup_instructions: ['step'],
    install: {
      darwin: { shell: 'bash', script: 'install-cursor.sh' },
      linux: { shell: 'bash', script: 'install-cursor.sh' },
      win32: { shell: 'powershell', script: 'install-cursor.ps1' },
    },
  };

  it('normalizes supported install platforms', () => {
    expect(normalizeInstallPlatform('darwin')).toBe('darwin');
    expect(normalizeInstallPlatform('linux')).toBe('linux');
    expect(normalizeInstallPlatform('win32')).toBe('win32');
    expect(normalizeInstallPlatform('freebsd')).toBeUndefined();
  });

  it('resolves install spec for the active platform', () => {
    expect(resolveInstallSpec(prerequisite, 'linux')).toEqual({
      shell: 'bash',
      script: 'install-cursor.sh',
    });
    expect(resolveInstallSpec(prerequisite, 'freebsd')).toBeUndefined();
  });

  it('formats install preview for display', () => {
    const spec = resolveInstallSpec(prerequisite, 'win32')!;
    expect(formatInstallPreview(spec)).toBe('powershell: install-cursor.ps1');
  });

  it('builds PowerShell spawn args', () => {
    expect(buildInstallSpawnArgs({ shell: 'powershell', script: 'irm x | iex' })).toEqual({
      command: 'powershell',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm x | iex'],
    });
  });

  it('builds bash spawn args', () => {
    expect(buildInstallSpawnArgs({ shell: 'bash', script: 'curl | bash' })).toEqual({
      command: 'bash',
      args: ['-c', 'curl | bash'],
    });
  });

  it('runs install subprocess via injectable spawn seam', async () => {
    const spawn = jest.fn().mockResolvedValue(0);
    const code = await runPrerequisiteInstall(
      { shell: 'bash', script: 'echo ok' },
      { spawn },
    );
    expect(code).toBe(0);
    expect(spawn).toHaveBeenCalled();
  });

  it('probes PATH lookup and known local bin dirs', () => {
    expect(
      probePathCommand('cursor-agent', {
        lookupOnPath: () => false,
        pathExists: (p) =>
          p.endsWith(path.join('.local', 'bin', 'cursor-agent')),
        homedir: '/home/user',
        platform: 'linux',
      }),
    ).toBe(true);
  });

  it('returns false when command is not found', () => {
    expect(
      probePathCommand('missing-cli', {
        lookupOnPath: () => false,
        pathExists: () => false,
      }),
    ).toBe(false);
  });

  it('lists known local bin directories per platform', () => {
    const linuxDirs = knownLocalBinDirs('/home/user', 'linux');
    expect(linuxDirs).toContain(path.join('/home/user', '.local', 'bin'));
    const winDirs = knownLocalBinDirs('C:\\Users\\me', 'win32');
    expect(winDirs.some((d) => d.includes('AppData'))).toBe(true);
  });

  it('prepends known local bin dirs to PATH once', () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    prependKnownLocalBinsToPath(env, { homedir: '/home/user', platform: 'linux' });
    expect(env.PATH).toBe(
      `${path.join('/home/user', '.local', 'bin')}:${path.join('/home/user', 'bin')}:/usr/bin`,
    );
    prependKnownLocalBinsToPath(env, { homedir: '/home/user', platform: 'linux' });
    expect(env.PATH).toBe(
      `${path.join('/home/user', '.local', 'bin')}:${path.join('/home/user', 'bin')}:/usr/bin`,
    );
  });

  it('formats post-install PATH refresh guidance', () => {
    const message = formatPostInstallPathRefreshMessage(
      'cursor-agent',
      'ai-provider-cursor',
      'linux',
    );
    expect(message).toContain('Installer succeeded');
    expect(message).toContain('cursor-agent');
    expect(message).toContain('~/.local/bin');
    expect(message).toContain('thonnas ai init --ai-provider-lib ai-provider-cursor');
  });

  it('probes HTTP service with injectable fetch', async () => {
    const fetch = jest.fn().mockResolvedValue({ ok: true });
    await expect(
      probeHttpService('http://127.0.0.1:11434', { fetch, timeoutMs: 100 }),
    ).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:11434/api/tags',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('returns false when HTTP probe fails or times out', async () => {
    const fetch = jest.fn().mockResolvedValue({ ok: false });
    await expect(
      probeHttpService('http://127.0.0.1:11434', { fetch }),
    ).resolves.toBe(false);

    const rejectFetch = jest.fn().mockRejectedValue(new Error('network'));
    await expect(
      probeHttpService('http://127.0.0.1:11434', { fetch: rejectFetch }),
    ).resolves.toBe(false);
  });

  it('returns false when global fetch is unavailable', async () => {
    const originalFetch = globalThis.fetch;
    // @ts-expect-error test seam — simulate environments without fetch
    globalThis.fetch = undefined;
    try {
      await expect(probeHttpService('http://127.0.0.1:11434')).resolves.toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

