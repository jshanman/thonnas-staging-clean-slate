import {
  DEFAULT_AI_CALL_TIMEOUT_SECS,
  formatAiCallTimeoutError,
  resolveCallTimeout,
} from '../capability';
import type { AiProviderCapability } from '../capability-schema';

const capability: AiProviderCapability = {
  providers: {
    call_timeout_secs: 180,
    models: {
      'gemma4:latest': {
        cost: 'low',
        quality: 'med',
        source: 'local',
        call_timeout_secs: 120,
      },
      auto: { cost: 'med', quality: 'high', source: 'cloud' },
    },
    strategies: {
      balanced: [{ model: 'gemma4:latest' }],
    },
  },
};

describe('resolveCallTimeout', () => {
  it('uses CLI default when capability omits timeouts', () => {
    const r = resolveCallTimeout({
      capability: { providers: { models: {}, strategies: {} } },
      env: {},
    });
    expect(r).toEqual({ timeoutSecs: DEFAULT_AI_CALL_TIMEOUT_SECS, source: 'default' });
  });

  it('uses provider call_timeout_secs when model has no override', () => {
    const r = resolveCallTimeout({
      capability,
      model: 'auto',
      env: {},
    });
    expect(r).toEqual({ timeoutSecs: 180, source: 'provider' });
  });

  it('uses model call_timeout_secs over provider default', () => {
    const r = resolveCallTimeout({
      capability,
      model: 'gemma4:latest',
      env: {},
    });
    expect(r).toEqual({ timeoutSecs: 120, source: 'model' });
  });

  it('honors explicit override over model and provider', () => {
    const r = resolveCallTimeout({
      capability,
      model: 'gemma4:latest',
      overrideSecs: 45,
      env: { THONNAS_CALL_TIMEOUT_SECS: '90' },
    });
    expect(r).toEqual({ timeoutSecs: 45, source: 'override' });
  });

  it('honors THONNAS_CALL_TIMEOUT_SECS env when no explicit override', () => {
    const r = resolveCallTimeout({
      capability,
      model: 'gemma4:latest',
      env: { THONNAS_CALL_TIMEOUT_SECS: '90' },
    });
    expect(r).toEqual({ timeoutSecs: 90, source: 'override' });
  });
});

describe('formatAiCallTimeoutError', () => {
  it('includes secs, model, and provider', () => {
    expect(
      formatAiCallTimeoutError({ secs: 300, model: 'auto', provider: 'cursor' }),
    ).toBe('AI call timed out after 300s (model=auto, provider=cursor)');
  });
});

