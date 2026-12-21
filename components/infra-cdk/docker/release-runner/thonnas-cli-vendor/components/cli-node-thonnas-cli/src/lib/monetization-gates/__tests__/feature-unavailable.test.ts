/**
 * @usecase MonetizationFeatureGate@1.0.0
 * @intent FEAT-005 T-8.6: the one plain refusal of a gated-off path (AC-9.4, AC-15.1, AC-15.2)
 */
import { MONETIZATION_FEATURES } from '../decisions';
import { FeatureUnavailableError, featureUnavailableFromServer } from '../feature-unavailable';
import { FEATURE_MESSAGES } from '../messages';

const refusal = (details: unknown, message = 'The server says no.') => ({ error: { code: 'feature_unavailable', message, details } });

describe('FeatureUnavailableError', () => {
  it('has a plain message per feature, exit code 1, and no payment words', () => {
    for (const feature of MONETIZATION_FEATURES) {
      const error = new FeatureUnavailableError(feature);
      expect(error.exitCode).toBe(1);
      expect(error.message).toBe(`[feature_unavailable] ${FEATURE_MESSAGES[feature]}`);
      expect(error.message).not.toMatch(/payment failed|declined|card|over budget/i);
    }
  });

  it('names the gated package when a set is refused as a whole', () => {
    const error = new FeatureUnavailableError('pay_on_install', '@vendor/paid-dep@1.0.0');
    expect(error.message).toBe(`[feature_unavailable] @vendor/paid-dep@1.0.0: ${FEATURE_MESSAGES.pay_on_install}`);
  });

  it('the --json extra fields carry the code, the feature and the package', () => {
    expect(new FeatureUnavailableError('pay_on_deploy', '@v/p@1.0.0').jsonPayload).toEqual({ reason: 'feature_unavailable', feature: 'pay_on_deploy', packageId: '@v/p@1.0.0' });
    expect(new FeatureUnavailableError('revenue_share').jsonPayload).toEqual({ reason: 'feature_unavailable', feature: 'revenue_share' });
  });

  it('an unknown feature falls back to a generic line without a key', () => {
    const error = new FeatureUnavailableError(undefined);
    expect(error.message).toMatch(/not available right now/);
    expect(error.jsonPayload).toEqual({ reason: 'feature_unavailable' });
  });
});

describe('featureUnavailableFromServer', () => {
  it('reads the 403 refusal with its feature and package, and shows the server message', () => {
    const error = featureUnavailableFromServer(403, refusal({ feature: 'subscribe_on_install', packageId: '@v/p' }, '@v/p: not now'));
    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect(error?.feature).toBe('subscribe_on_install');
    expect(error?.packageId).toBe('@v/p');
    expect(error?.message).toBe('[feature_unavailable] @v/p: not now');
  });

  it('keeps the own wording when the server sent no message', () => {
    const error = featureUnavailableFromServer(403, { error: { code: 'feature_unavailable', details: { feature: 'revenue_share' } } });
    expect(error?.message).toBe(`[feature_unavailable] ${FEATURE_MESSAGES.revenue_share}`);
  });

  it('an unknown feature key is dropped, not trusted', () => {
    const error = featureUnavailableFromServer(403, refusal({ feature: 'mystery', packageId: 42 }));
    expect(error?.feature).toBeUndefined();
    expect(error?.packageId).toBeUndefined();
  });

  it('anything else is not this refusal', () => {
    expect(featureUnavailableFromServer(402, refusal({}))).toBeNull();
    expect(featureUnavailableFromServer(403, { error: { code: 'purchases_unavailable' } })).toBeNull();
    expect(featureUnavailableFromServer(403, null)).toBeNull();
    expect(featureUnavailableFromServer(403, 'text')).toBeNull();
    expect(featureUnavailableFromServer(200, refusal({}))).toBeNull();
  });
});

