import { describe, it, expect } from '@jest/globals';
import { parseCliAiProviderSpec } from '../cli-provider-spec';

describe('parseCliAiProviderSpec', () => {
  it('treats empty and the commander default as no host override', () => {
    expect(parseCliAiProviderSpec(undefined)).toEqual({ inline: false });
    expect(parseCliAiProviderSpec('')).toEqual({ inline: false });
    expect(parseCliAiProviderSpec('cursor')).toEqual({ inline: false });
  });

  it('detects inline deferral', () => {
    expect(parseCliAiProviderSpec('inline')).toEqual({ inline: true });
  });

  it('maps ollama-<model> onto the ollama lib + model pin', () => {
    expect(parseCliAiProviderSpec('ollama-codellama:7b')).toEqual({
      inline: false,
      providerOverride: 'ai-provider-ollama',
      model: 'codellama:7b',
    });
  });

  it('maps bare ollama and explicit lib keys', () => {
    expect(parseCliAiProviderSpec('ollama')).toEqual({
      inline: false,
      providerOverride: 'ai-provider-ollama',
    });
    expect(parseCliAiProviderSpec('ai-provider-ollama')).toEqual({
      inline: false,
      providerOverride: 'ai-provider-ollama',
    });
    expect(parseCliAiProviderSpec('mock')).toEqual({
      inline: false,
      providerOverride: 'ai-provider-mock',
    });
  });
});

