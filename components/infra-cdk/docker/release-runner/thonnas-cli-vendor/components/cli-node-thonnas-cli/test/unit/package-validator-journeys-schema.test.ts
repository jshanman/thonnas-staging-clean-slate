/**
 * Unit tests for PackageValidator's thonnas-journeys-schema rule
 *
 * Uses temp component fixtures so tests do not depend on monorepo components shipping journeys.
 */

import { PackageValidator } from '../../src/lib/package-validator';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

describe('PackageValidator - thonnas-journeys-schema rule', () => {
  let validator: PackageValidator;

  beforeEach(() => {
    validator = new PackageValidator();
  });

  async function writeFixtureComponent(journeysContent?: unknown): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkgval-journeys-'));
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
      name: '@thonnas/fixture-journeys',
      version: '1.0.0',
    });
    if (journeysContent !== undefined) {
      await fs.writeJson(path.join(dir, 'thonnas-journeys.json'), journeysContent);
    }
    return dir;
  }

  function journeyErrors(result: Awaited<ReturnType<PackageValidator['validate']>>) {
    return result.errors.filter((e) => e.rule === 'thonnas-journeys-schema');
  }

  it('passes when no thonnas-journeys.json is present (opt-in, AC-4.4)', async () => {
    const componentPath = await writeFixtureComponent(undefined);
    const result = await validator.validate(componentPath);
    expect(journeyErrors(result)).toHaveLength(0);
  });

  it('passes with a valid thonnas-journeys.json', async () => {
    const componentPath = await writeFixtureComponent({
      journeys: [
        {
          id: 'fixture.journey',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 'step-1', description: 'Do the thing' }],
          use_case_ids: ['fixture-use-case'],
          owned_paths: ['src/**'],
          status: 'active',
        },
      ],
    });
    const result = await validator.validate(componentPath);
    expect(journeyErrors(result)).toHaveLength(0);
  });

  it('reports a schema error for a malformed thonnas-journeys.json', async () => {
    const componentPath = await writeFixtureComponent({
      journeys: [{ id: 'fixture.journey' }],
    });
    const result = await validator.validate(componentPath);
    expect(journeyErrors(result).length).toBeGreaterThan(0);
  });

  it('reports an error for invalid JSON content', async () => {
    const componentPath = await writeFixtureComponent(undefined);
    await fs.writeFile(path.join(componentPath, 'thonnas-journeys.json'), '{ not valid json', 'utf8');
    const result = await validator.validate(componentPath);
    const errors = journeyErrors(result);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].message).toMatch(/Invalid JSON/);
  });


  // FEAT-001 P2 — feature members through the single-manifest rule (AC-11.1)
  it('passes with features[] members and a listed step.feature', async () => {
    const componentPath = await writeFixtureComponent({
      journeys: [
        {
          id: 'fixture.features',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 'step-1', description: 'Do the thing', feature: 'promo_banner' }],
          features: ['checkout_redesign', { key: 'promo_banner', default_enabled: true }],
          use_case_ids: ['fixture-use-case'],
          owned_paths: ['src/**'],
          status: 'active',
        },
      ],
    });
    const result = await validator.validate(componentPath);
    expect(journeyErrors(result)).toHaveLength(0);
  });

  it('fails a bad-grammar feature key with the member path and the fixed message', async () => {
    const componentPath = await writeFixtureComponent({
      journeys: [
        {
          id: 'fixture.bad',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 'step-1', description: 'Do the thing' }],
          features: ['Checkout'],
          use_case_ids: ['fixture-use-case'],
          owned_paths: ['src/**'],
          status: 'active',
        },
      ],
    });
    const result = await validator.validate(componentPath);
    const errors = journeyErrors(result);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toBe('journeys.0.features.0: feature key does not match the feature key grammar');
  });
});

