import {
  parsePrerequisiteError,
  formatPrerequisiteGuidance,
  summarizePrerequisiteFailure,
  showPrerequisiteGuidance,
} from '../init-prerequisites';
import type { AiProviderManifest } from '../manifest-types';

const manifest: AiProviderManifest = {
  default_model: 'auto',
  rules_format: 'cursor',
  runtime_entry: 'dist/runtime.js',
  prerequisite: {
    kind: 'path_command',
    command: 'cursor-agent',
    auto_install: true,
    docs_url: 'https://cursor.com/docs/cli/overview',
    setup_instructions: ['Run the Cursor install script', 'Verify: cursor-agent --version'],
  },
};

describe('init-prerequisites', () => {
  it('parses THONNAS_AI_PREREQ prefixed errors', () => {
    const parsed = parsePrerequisiteError(
      'Provider init_hook failed: THONNAS_AI_PREREQ:path_command|cursor-agent|CLI missing',
    );
    expect(parsed).toEqual({
      kind: 'path_command',
      target: 'cursor-agent',
      message: 'CLI missing',
    });
  });

  it('parses http_service URLs with pipe delimiter', () => {
    const parsed = parsePrerequisiteError(
      'THONNAS_AI_PREREQ:http_service|http://127.0.0.1:11434|daemon down',
    );
    expect(parsed).toEqual({
      kind: 'http_service',
      target: 'http://127.0.0.1:11434',
      message: 'daemon down',
    });
  });

  it('parses legacy path_command messages', () => {
    const parsed = parsePrerequisiteError('cursor-agent CLI not found on PATH.');
    expect(parsed?.kind).toBe('path_command');
    expect(parsed?.target).toBe('cursor-agent');
  });

  it('parses legacy http_service messages', () => {
    const parsed = parsePrerequisiteError(
      'Ollama daemon not reachable at http://127.0.0.1:11434. Start it.',
    );
    expect(parsed?.kind).toBe('http_service');
    expect(parsed?.target).toBe('http://127.0.0.1:11434');
  });

  it('formats guidance from manifest prerequisite', () => {
    const parsed = parsePrerequisiteError(
      'THONNAS_AI_PREREQ:path_command|cursor-agent|cursor-agent CLI not found on PATH.',
    )!;
    const lines = formatPrerequisiteGuidance(manifest.prerequisite, parsed);
    expect(lines.some((l) => l.includes('https://cursor.com/docs/cli/overview'))).toBe(true);
    expect(lines.some((l) => l.includes('Run the Cursor install script'))).toBe(true);
    expect(lines.some((l) => l.includes('PATH may need to refresh'))).toBe(true);
    expect(lines.some((l) => l.includes('offer to run the official installer'))).toBe(true);
  });

  it('formats doctor-specific guidance without init install offer', () => {
    const parsed = parsePrerequisiteError(
      'THONNAS_AI_PREREQ:path_command|cursor-agent|cursor-agent CLI not found on PATH.',
    )!;
    const lines = formatPrerequisiteGuidance(manifest.prerequisite, parsed, {
      context: 'doctor',
    });
    expect(lines.some((l) => l.includes('thonnas doctor ai'))).toBe(true);
    expect(lines.some((l) => l.includes('offer to run the official installer'))).toBe(false);
    expect(lines.some((l) => l.includes('re-run init'))).toBe(false);
  });

  it('notes when auto_install is false', () => {
    const ollamaManifest: AiProviderManifest = {
      ...manifest,
      prerequisite: {
        kind: 'http_service',
        auto_install: false,
        docs_url: 'https://ollama.com/download',
        setup_instructions: ['Install Ollama'],
      },
    };
    const parsed = parsePrerequisiteError(
      'THONNAS_AI_PREREQ:http_service|http://127.0.0.1:11434|daemon down',
    )!;
    const lines = formatPrerequisiteGuidance(ollamaManifest.prerequisite, parsed);
    expect(lines.some((l) => l.includes('Automated install is not available'))).toBe(true);
  });

  it('showPrerequisiteGuidance prints under --ni without confirm', async () => {
    const logs: string[] = [];
    const parsed = parsePrerequisiteError(
      'THONNAS_AI_PREREQ:path_command|claude|claude CLI not found on PATH.',
    )!;
    await showPrerequisiteGuidance(manifest, parsed, {
      ni: true,
      log: (line) => logs.push(line),
    });
    expect(logs.some((l) => l.includes('prerequisite not met'))).toBe(true);
    expect(logs.some((l) => l.includes('cursor.com'))).toBe(true);
    expect(logs.some((l) => l.includes('skipped under --ni'))).toBe(true);
  });

  it('showPrerequisiteGuidance respects declined confirm with docs_url only', async () => {
    const logs: string[] = [];
    const parsed = parsePrerequisiteError(
      'THONNAS_AI_PREREQ:path_command|cursor-agent|missing',
    )!;
    await showPrerequisiteGuidance(manifest, parsed, {
      confirmShowGuidance: async () => false,
      log: (line) => logs.push(line),
    });
    expect(logs).toEqual(['See: https://cursor.com/docs/cli/overview']);
  });

  it('summarizePrerequisiteFailure describes path vs http', () => {
    expect(
      summarizePrerequisiteFailure({
        kind: 'path_command',
        target: 'claude',
        message: 'x',
      }),
    ).toContain('claude');
    expect(
      summarizePrerequisiteFailure({
        kind: 'http_service',
        target: 'http://127.0.0.1:11434',
        message: 'x',
      }),
    ).toContain('127.0.0.1');
  });
});

