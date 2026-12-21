import {
  executeDoctorAi,
  runDoctorAi,
} from '../doctor-ai-command';
import type { AiProviderManifest } from '../../../lib/ai-provider-host/manifest-types';

describe('doctor-ai-command', () => {
  const manifest: AiProviderManifest = {
    default_model: 'auto',
    rules_format: 'cursor',
    runtime_entry: 'dist/runtime.js',
    prerequisite: {
      kind: 'path_command',
      command: 'cursor-agent',
      auto_install: true,
      docs_url: 'https://example.com/docs',
      setup_instructions: ['Install cursor-agent'],
    },
  };

  it('returns structured JSON result on pass', async () => {
    const result = await runDoctorAi(
      { provider: 'ai-provider-cursor' },
      {
        resolveDoctorAiProvider: async () => ({
          providerKey: 'ai-provider-cursor',
          libRoot: '/tmp/lib',
          manifest,
        }),
        checkAiProviderPrerequisite: async () => ({
          ok: true,
          kind: 'path_command',
          target: 'cursor-agent',
        }),
      },
    );

    expect(result).toEqual({
      ok: true,
      provider: 'ai-provider-cursor',
      prerequisite: {
        kind: 'path_command',
        target: 'cursor-agent',
        ok: true,
        message: undefined,
      },
      credential: expect.any(Object),
    });
  });

  it('exits 1 on prerequisite failure and prints guidance', async () => {
    const logs: string[] = [];
    const exit = jest.fn((code: number) => {
      throw new Error(`exit:${code}`);
    });

    await expect(
      executeDoctorAi(
        { provider: 'ai-provider-cursor' },
        {
          resolveDoctorAiProvider: async () => ({
            providerKey: 'ai-provider-cursor',
            libRoot: '/tmp/lib',
            manifest,
          }),
          checkAiProviderPrerequisite: async () => ({
            ok: false,
            kind: 'path_command',
            target: 'cursor-agent',
            message: 'cursor-agent CLI not found on PATH.',
          }),
          log: (line) => logs.push(line),
          guidanceLog: (line) => logs.push(line),
          exit: exit as (code: number) => never,
        },
      ),
    ).rejects.toThrow('exit:1');

    expect(logs.some((line) => line.includes('Suggested fixes'))).toBe(true);
    expect(logs.some((line) => line.includes('https://example.com/docs'))).toBe(true);
    expect(logs.some((line) => line.includes('thonnas doctor ai'))).toBe(true);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('prints guidance on failure even under --quiet', async () => {
    const guidanceLines: string[] = [];
    const exit = jest.fn((code: number) => {
      throw new Error(`exit:${code}`);
    });

    await expect(
      executeDoctorAi(
        { provider: 'ai-provider-cursor', quiet: true },
        {
          resolveDoctorAiProvider: async () => ({
            providerKey: 'ai-provider-cursor',
            libRoot: '/tmp/lib',
            manifest,
          }),
          checkAiProviderPrerequisite: async () => ({
            ok: false,
            kind: 'path_command',
            target: 'cursor-agent',
            message: 'missing',
          }),
          guidanceLog: (line) => guidanceLines.push(line),
          exit: exit as (code: number) => never,
        },
      ),
    ).rejects.toThrow('exit:1');

    expect(guidanceLines).toContain('Suggested fixes:');
  });

  it('emits JSON and exits 1 on failure', async () => {
    const jsonLines: unknown[] = [];
    const exit = jest.fn((code: number) => {
      throw new Error(`exit:${code}`);
    });

    await expect(
      executeDoctorAi(
        { provider: 'ai-provider-cursor', json: true },
        {
          resolveDoctorAiProvider: async () => ({
            providerKey: 'ai-provider-cursor',
            libRoot: '/tmp/lib',
            manifest,
          }),
          checkAiProviderPrerequisite: async () => ({
            ok: false,
            kind: 'path_command',
            target: 'cursor-agent',
            message: 'missing',
          }),
          logJson: (payload) => jsonLines.push(payload),
          exit: exit as (code: number) => never,
        },
      ),
    ).rejects.toThrow('exit:1');

    expect(jsonLines[0]).toEqual({
      ok: false,
      provider: 'ai-provider-cursor',
      prerequisite: {
        kind: 'path_command',
        target: 'cursor-agent',
        ok: false,
        message: 'missing',
      },
      credential: expect.any(Object),
    });
  });
});

