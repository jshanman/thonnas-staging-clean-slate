import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  checkAiProviderPrerequisite,
  resolveDoctorAiProvider,
  resolveHttpServiceTarget,
} from '../doctor-ai-prerequisite';
import type { AiProviderManifest } from '../manifest-types';
import { writeAiReady } from '../ai-ready';

describe('doctor-ai-prerequisite', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-doctor-ai-'));
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  const pathManifest: AiProviderManifest = {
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

  const httpManifest: AiProviderManifest = {
    default_model: 'gemma',
    rules_format: 'prompt-prefix',
    runtime_entry: 'dist/runtime.js',
    prerequisite: {
      kind: 'http_service',
      service_url: 'http://127.0.0.1:11434',
      service_url_env: 'OLLAMA_HOST',
      auto_install: false,
      docs_url: 'https://example.com/ollama',
      setup_instructions: ['Start ollama serve'],
    },
  };

  it('resolves http service target from env override', () => {
    expect(
      resolveHttpServiceTarget(httpManifest.prerequisite!, {
        OLLAMA_HOST: 'http://localhost:9999/',
      }),
    ).toBe('http://localhost:9999');
  });

  it('falls back to service_url when env override is unset', () => {
    expect(resolveHttpServiceTarget(httpManifest.prerequisite!, {})).toBe(
      'http://127.0.0.1:11434',
    );
  });

  it('checks path_command prerequisite pass and fail', async () => {
    const pass = await checkAiProviderPrerequisite(pathManifest, {
      probePathCommand: () => true,
    });
    expect(pass).toEqual({
      ok: true,
      kind: 'path_command',
      target: 'cursor-agent',
      message: undefined,
    });

    const fail = await checkAiProviderPrerequisite(pathManifest, {
      probePathCommand: () => false,
    });
    expect(fail).toMatchObject({
      ok: false,
      kind: 'path_command',
      target: 'cursor-agent',
    });
  });

  it('checks http_service prerequisite pass and fail', async () => {
    const pass = await checkAiProviderPrerequisite(httpManifest, {
      probeHttpService: async () => true,
    });
    expect(pass).toEqual({
      ok: true,
      kind: 'http_service',
      target: 'http://127.0.0.1:11434',
      message: undefined,
    });

    const fail = await checkAiProviderPrerequisite(httpManifest, {
      probeHttpService: async () => false,
    });
    expect(fail).toMatchObject({
      ok: false,
      kind: 'http_service',
      target: 'http://127.0.0.1:11434',
    });
  });

  it('returns error when prerequisite block is missing', async () => {
    const result = await checkAiProviderPrerequisite({
      default_model: 'x',
      rules_format: 'agentsmd',
      runtime_entry: 'dist/runtime.js',
    });
    expect(result).toEqual({ error: 'Provider manifest has no prerequisite block.' });
  });

  it('resolves provider from ai-ready sentinel', async () => {
    const libRoot = path.join(projectRoot, '.thonnas', 'libs', 'ai-provider-cursor');
    await fs.ensureDir(libRoot);
    await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
      name: '@thonnas/ai-provider-cursor',
      version: '0.1.0',
      thonnas: {
        package_type: 'lib',
        lib_type: 'ai-provider',
        ai_provider: pathManifest,
      },
    });
    await writeAiReady(projectRoot, {
      provider: 'ai-provider-cursor',
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });

    const resolved = await resolveDoctorAiProvider(projectRoot);
    expect(resolved).toMatchObject({
      providerKey: 'ai-provider-cursor',
      libRoot,
    });
  });

  it('resolves provider from --provider override', async () => {
    const libRoot = path.join(projectRoot, '.thonnas', 'libs', 'ai-provider-ollama');
    await fs.ensureDir(libRoot);
    await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
      name: '@thonnas/ai-provider-ollama',
      version: '0.1.0',
      thonnas: {
        package_type: 'lib',
        lib_type: 'ai-provider',
        ai_provider: httpManifest,
      },
    });

    const resolved = await resolveDoctorAiProvider(projectRoot, 'ai-provider-ollama');
    expect(resolved).toMatchObject({
      providerKey: 'ai-provider-ollama',
      manifest: httpManifest,
    });
  });

  it('returns clear error when ai-ready is missing and no override', async () => {
    const resolved = await resolveDoctorAiProvider(projectRoot);
    expect(resolved).toEqual({
      error: 'No AI provider configured. Run thonnas ai init or pass --provider <key>.',
    });
  });
});

