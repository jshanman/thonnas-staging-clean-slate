import { z } from 'zod';
import {
  parseJourneysFile,
  FEATURE_MEMBER_SHAPE_MESSAGE,
  journeySchema,
  journeyStepSchema,
  normalizeFeatureMember,
  FEATURE_KEY_GRAMMAR_MESSAGE,
} from '../journey-schema';

describe('journey-schema', () => {
  const validJourney = {
    id: 'cli.journeys.validate',
    actor: { type: 'person' as const, role: 'component-author' },
    scope: 'component' as const,
    steps: [{ id: 'run-validate', description: 'Run thonnas journeys validate' }],
    use_case_ids: ['journey-validation'],
    owned_paths: ['src/lib/journeys/**', 'src/commands/journeys/**'],
    status: 'active' as const,
  };

  it('accepts a valid journey entry', () => {
    const result = parseJourneysFile({ journeys: [validJourney] });
    expect(result.valid).toBe(true);
    expect(result.journeys).toHaveLength(1);
    expect(result.issues).toHaveLength(0);
  });

  it('rejects a journey missing a required field', () => {
    const { id: _id, ...withoutId } = validJourney;
    const result = parseJourneysFile({ journeys: [withoutId] });
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.path.includes('id'))).toBe(true);
  });

  it('rejects a journey with an invalid enum value', () => {
    const invalid = { ...validJourney, status: 'nope' };
    const result = parseJourneysFile({ journeys: [invalid] });
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.path.includes('status'))).toBe(true);
  });

  it('rejects a journey with empty owned_paths (mandatory per AC-4.1)', () => {
    const invalid = { ...validJourney, owned_paths: [] };
    const result = parseJourneysFile({ journeys: [invalid] });
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.path.includes('owned_paths'))).toBe(true);
  });

  it('rejects a journey with neither feature_ref nor steps', () => {
    const { steps: _steps, ...withoutSteps } = validJourney;
    const result = parseJourneysFile({ journeys: [withoutSteps] });
    expect(result.valid).toBe(false);
  });

  it('accepts a journey declaring variant_of (AC-17.1)', () => {
    const withVariantOf = { ...validJourney, variant_of: ['cli.journeys.validate.v2'] };
    const result = parseJourneysFile({ journeys: [withVariantOf] });
    expect(result.valid).toBe(true);
    expect(result.journeys[0].variant_of).toEqual(['cli.journeys.validate.v2']);
  });

  it('accepts a journey omitting variant_of (optional field)', () => {
    const result = parseJourneysFile({ journeys: [validJourney] });
    expect(result.valid).toBe(true);
    expect(result.journeys[0].variant_of).toBeUndefined();
  });


  // FEAT-001 P2 — feature members (AC-7.1, AC-11.1, AC-11.3, AC-7.4, AC-14.4)
  describe('feature members', () => {
    // Same strings `@thonnas/contracts` names.json lists under `invalidFeatureKeys`
    const BAD_KEYS = ['Checkout', 'checkout__redesign', '_x', 'x_', '1x', 'checkout-redesign', 'checkout.redesign', ''];

    it('accepts a bare feature key member', () => {
      const result = parseJourneysFile({ journeys: [{ ...validJourney, features: ['checkout_redesign'] }] });
      expect(result.valid).toBe(true);
      expect(result.journeys[0].features).toEqual(['checkout_redesign']);
    });

    it('accepts an object member with and without default_enabled / description', () => {
      const result = parseJourneysFile({
        journeys: [
          {
            ...validJourney,
            features: [
              { key: 'checkout_redesign', default_enabled: true, description: 'New checkout' },
              { key: 'promo_banner' },
            ],
          },
        ],
      });
      expect(result.valid).toBe(true);
      expect(result.journeys[0].features).toHaveLength(2);
    });

    it('accepts a mixed array of bare and object members and a listed step.feature', () => {
      const result = parseJourneysFile({
        journeys: [
          {
            ...validJourney,
            features: ['checkout_redesign', { key: 'promo_banner', default_enabled: false }],
            steps: [{ id: 'show-banner', description: 'Show the banner', feature: 'promo_banner' }],
          },
        ],
      });
      expect(result.valid).toBe(true);
      expect(result.journeys[0].steps?.[0].feature).toBe('promo_banner');
    });

    it.each(BAD_KEYS)('rejects bad grammar %p in features[] with the member path and the fixed message', (bad) => {
      const result = parseJourneysFile({ journeys: [{ ...validJourney, features: [bad] }] });
      expect(result.valid).toBe(false);
      const issue = result.issues.find((i) => i.path === 'journeys.0.features.0');
      expect(issue?.message).toBe(FEATURE_KEY_GRAMMAR_MESSAGE);
    });

    it('rejects bad grammar in an object member key and in step.feature', () => {
      const result = parseJourneysFile({
        journeys: [
          {
            ...validJourney,
            features: [{ key: 'Checkout' }],
            steps: [{ id: 's1', description: 'x', feature: 'a__b' }],
          },
        ],
      });
      expect(result.valid).toBe(false);
      expect(result.issues.some((i) => i.path === 'journeys.0.features.0.key' && i.message === FEATURE_KEY_GRAMMAR_MESSAGE)).toBe(true);
      expect(result.issues.some((i) => i.path === 'journeys.0.steps.0.feature' && i.message === FEATURE_KEY_GRAMMAR_MESSAGE)).toBe(true);
    });

    it('reports a member that is neither form (missing key) with the shape message', () => {
      const result = parseJourneysFile({ journeys: [{ ...validJourney, features: [{ default_enabled: true }] }] });
      expect(result.valid).toBe(false);
      expect(result.issues).toContainEqual({ path: 'journeys.0.features.0', message: FEATURE_MEMBER_SHAPE_MESSAGE });
    });

    it('rejects an unknown field on an object member (strict)', () => {
      const result = parseJourneysFile({
        journeys: [{ ...validJourney, features: [{ key: 'checkout_redesign', defaultEnabled: true }] }],
      });
      expect(result.valid).toBe(false);
      expect(result.issues.some((i) => i.path.startsWith('journeys.0.features.0'))).toBe(true);
    });

    it('parses a journey without features identically to before (AC-11.1, AC-14.4)', () => {
      const result = parseJourneysFile({ journeys: [validJourney] });
      expect(result).toEqual({ valid: true, journeys: [validJourney], issues: [], useCases: {} });
      expect(result.journeys[0].features).toBeUndefined();
    });

    it('pins the schema shape: no params/allocation/weight/experiment field (AC-7.4, AC-11.3)', () => {
      const stepKeys = Object.keys(journeyStepSchema.shape).sort();
      expect(stepKeys).toEqual(['description', 'feature', 'id', 'use_case_ids']);
      const shape = journeySchema.innerType().shape;
      const journeyKeys = Object.keys(shape).sort();
      expect(journeyKeys).toEqual(
        ['actor', 'downstream_of', 'feature_ref', 'features', 'id', 'impacts', 'owned_paths', 'scope', 'status', 'steps', 'use_case_ids', 'variant_of'],
      );
      for (const forbidden of ['params', 'allocation', 'weight', 'experiment', 'variants']) {
        expect(journeyKeys).not.toContain(forbidden);
      }
      expect(shape.variant_of).toBeInstanceOf(z.ZodOptional);
    });

    it('normalizeFeatureMember gives both forms one shape', () => {
      expect(normalizeFeatureMember('checkout_redesign')).toEqual({ key: 'checkout_redesign' });
      expect(normalizeFeatureMember({ key: 'promo_banner', default_enabled: true })).toEqual({
        key: 'promo_banner',
        default_enabled: true,
        description: undefined,
      });
    });
  });

  describe('FEAT-015 step use_case_ids and domains', () => {
    const withStep = (step: Record<string, unknown>) => ({
      journeys: [{ ...validJourney, steps: [{ id: 's', description: 'd', ...step }] }],
    });

    it('accepts step use_case_ids, an empty list, and absence', () => {
      expect(parseJourneysFile(withStep({ use_case_ids: ['journey-validation'] })).valid).toBe(true);
      expect(parseJourneysFile(withStep({ use_case_ids: [] })).valid).toBe(true);
      expect(parseJourneysFile(withStep({})).valid).toBe(true);
    });

    it('rejects non-string or empty-string step use_case_ids', () => {
      expect(parseJourneysFile(withStep({ use_case_ids: [1] })).valid).toBe(false);
      expect(parseJourneysFile(withStep({ use_case_ids: [''] })).valid).toBe(false);
    });

    it('parses a use_cases map and domains allow-list', () => {
      const result = parseJourneysFile({
        journeys: [validJourney],
        use_cases: { Password: { domain: 'user-management' } },
        domains: ['user-management', 'ecommerce'],
      });
      expect(result.valid).toBe(true);
      expect(result.useCases).toEqual({ Password: { domain: 'user-management' } });
      expect(result.domains).toEqual(['user-management', 'ecommerce']);
    });

    it('rejects a bad domain slug; extra keys on a use_cases entry are ignored (forward compatible)', () => {
      expect(parseJourneysFile({ journeys: [validJourney], use_cases: { P: { domain: 'User Mgmt' } } }).valid).toBe(false);
      expect(parseJourneysFile({ journeys: [validJourney], use_cases: { P: { domain: 'a', other: 1 } } }).valid).toBe(true);
      expect(parseJourneysFile({ journeys: [validJourney], domains: ['Bad_Slug'] }).valid).toBe(false);
    });

    it('files without the new fields parse with empty useCases and undefined domains; unknown top-level keys stay accepted', () => {
      const result = parseJourneysFile({ journeys: [validJourney], futureKey: true });
      expect(result.valid).toBe(true);
      expect(result.useCases).toEqual({});
      expect(result.domains).toBeUndefined();
    });
  });
});

