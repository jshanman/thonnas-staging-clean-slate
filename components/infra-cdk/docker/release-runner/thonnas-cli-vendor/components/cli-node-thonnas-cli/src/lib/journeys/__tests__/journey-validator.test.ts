import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  JourneyValidator,
  JourneyUnit,
  resolveE2ESpecPath,
  checkStepFeatures,
  checkFeatureDefaultConflicts,
} from '../journey-validator';

describe('JourneyValidator', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'journey-validator-'));
    await fs.mkdirp(path.join(projectRoot, 'components'));
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  async function writeComponent(opts: {
    name: string;
    modulePath?: string;
    journeys?: unknown;
    sourceFiles?: Record<string, string>;
  }): Promise<string> {
    const dir = path.join(projectRoot, 'components', opts.name);
    await fs.mkdirp(dir);
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${opts.name}`,
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        ...(opts.modulePath ? { module_path: opts.modulePath } : {}),
      },
    });
    if (opts.journeys !== undefined) {
      await fs.writeJson(path.join(dir, 'thonnas-journeys.json'), opts.journeys);
    }
    for (const [relPath, content] of Object.entries(opts.sourceFiles ?? {})) {
      const filePath = path.join(dir, relPath);
      await fs.mkdirp(path.dirname(filePath));
      await fs.writeFile(filePath, content, 'utf8');
    }
    return dir;
  }

  async function writeModule(componentDir: string, modulePath: string, name: string): Promise<void> {
    const moduleDir = path.join(componentDir, modulePath, name);
    await fs.mkdirp(moduleDir);
    await fs.writeJson(path.join(moduleDir, 'thonnas-package.json'), {
      name,
      version: '1.0.0',
      thonnas: { package_type: 'module' },
    });
  }

  // @intent Write a journey's e2e spec at its real resolveE2ESpecPath convention location —
  // never hand-construct the path in a test, or a convention-path bug in the source would be
  // invisible (the test would still "work" by accident)
  async function writeE2ESpec(unitPath: string, journeyId: string, kind: JourneyUnit['kind'] = 'component'): Promise<void> {
    const specPath = resolveE2ESpecPath({ kind, key: '', path: unitPath, filterKey: '' }, journeyId);
    await fs.mkdirp(path.dirname(specPath));
    await fs.writeFile(specPath, '#!/usr/bin/env bash\nexit 0\n', 'utf8');
  }

  it('reports a clean result for a well-formed, fully-referenced journey', async () => {
    const componentDir = await writeComponent({
      name: 'clean-component',
      journeys: {
        journeys: [
          {
            id: 'clean.journey',
            actor: { type: 'person' },
            scope: 'component',
            steps: [{ id: 's1', description: 'do it' }],
            use_case_ids: ['CleanFlow'],
            owned_paths: ['src/**'],
            status: 'active',
          },
        ],
      },
      sourceFiles: {
        'src/index.ts': '// @usecase CleanFlow@1.0.0\nexport function run() {}',
      },
    });
    await writeE2ESpec(componentDir, 'clean.journey');

    const validator = new JourneyValidator(projectRoot);
    const result = await validator.validate();

    expect(result.findings).toHaveLength(0);
    expect(result.journeys).toHaveLength(1);
  });

  it('does not flag an @usecase annotation unrelated to any journey as a violation', async () => {
    // @intent `@usecase` is architecture-thonnas's general traceability tag, used far more
    // broadly than journeys alone — a name with no declared journey must be silently ignored,
    // not reported as an "orphan" (that check was removed; see journey-validator.ts's header).
    await writeComponent({
      name: 'unrelated-component',
      sourceFiles: {
        'src/index.ts': '// @usecase SomethingUnrelated@1.0.0\nexport function run() {}',
      },
    });

    const validator = new JourneyValidator(projectRoot);
    const result = await validator.validate();

    expect(result.findings).toHaveLength(0);
  });

  it('flags a dead journey with zero code references', async () => {
    await writeComponent({
      name: 'dead-component',
      journeys: {
        journeys: [
          {
            id: 'dead.journey',
            actor: { type: 'person' },
            scope: 'component',
            steps: [{ id: 's1', description: 'do it' }],
            use_case_ids: ['DeadFlow'],
            owned_paths: ['src/**'],
            status: 'active',
          },
        ],
      },
    });

    const validator = new JourneyValidator(projectRoot);
    const result = await validator.validate();

    const deadFindings = result.findings.filter((f) => f.category === 'dead-journey');
    expect(deadFindings).toHaveLength(1);
    expect(deadFindings[0].journeyId).toBe('dead.journey');
  });

  it('flags only the missing use_case_id when a journey is partially covered', async () => {
    await writeComponent({
      name: 'partial-component',
      journeys: {
        journeys: [
          {
            id: 'partial.journey',
            actor: { type: 'person' },
            scope: 'component',
            steps: [
              { id: 's1', description: 'do it' },
              { id: 's2', description: 'do it too' },
            ],
            use_case_ids: ['CoveredFlow', 'UncoveredFlow'],
            owned_paths: ['src/**'],
            status: 'active',
          },
        ],
      },
      sourceFiles: {
        'src/index.ts': '// @usecase CoveredFlow@1.0.0\nexport function run() {}',
      },
    });

    const validator = new JourneyValidator(projectRoot);
    const result = await validator.validate();

    const deadFindings = result.findings.filter((f) => f.category === 'dead-journey');
    expect(deadFindings).toHaveLength(1);
    expect(deadFindings[0].message).toContain('UncoveredFlow');
  });

  it('flags a component-scope journey fully contained in one sibling module for demotion (AC-4.2)', async () => {
    const componentDir = await writeComponent({
      name: 'placement-component',
      modulePath: 'src/modules',
      journeys: {
        journeys: [
          {
            id: 'placement.journey',
            actor: { type: 'person' },
            scope: 'component',
            steps: [{ id: 's1', description: 'do it' }],
            use_case_ids: ['uc'],
            owned_paths: ['src/modules/health/**'],
            status: 'draft',
          },
        ],
      },
    });
    await writeModule(componentDir, 'src/modules', 'health');

    const validator = new JourneyValidator(projectRoot);
    const result = await validator.validate();

    const placementFindings = result.findings.filter((f) => f.category === 'placement');
    expect(placementFindings).toHaveLength(1);
    expect(placementFindings[0].journeyId).toBe('placement.journey');
  });

  it('does not flag placement when owned_paths span more than one sibling module', async () => {
    const componentDir = await writeComponent({
      name: 'spanning-component',
      modulePath: 'src/modules',
      journeys: {
        journeys: [
          {
            id: 'spanning.journey',
            actor: { type: 'person' },
            scope: 'component',
            steps: [{ id: 's1', description: 'do it' }],
            use_case_ids: ['uc'],
            owned_paths: ['src/modules/health/**', 'src/modules/billing/**'],
            status: 'draft',
          },
        ],
      },
    });
    await writeModule(componentDir, 'src/modules', 'health');
    await writeModule(componentDir, 'src/modules', 'billing');

    const validator = new JourneyValidator(projectRoot);
    const result = await validator.validate();

    const placementFindings = result.findings.filter((f) => f.category === 'placement');
    expect(placementFindings).toHaveLength(0);
  });

  it('propagates schema errors from a malformed thonnas-journeys.json', async () => {
    await writeComponent({
      name: 'malformed-component',
      journeys: { journeys: [{ id: 'incomplete' }] },
    });

    const validator = new JourneyValidator(projectRoot);
    const result = await validator.validate();

    const schemaFindings = result.findings.filter((f) => f.category === 'schema');
    expect(schemaFindings.length).toBeGreaterThan(0);
  });

  describe('project-scope discovery (Phase 6, AC-14.1/AC-15.1)', () => {
    async function writeProjectJourney(journeys: unknown): Promise<void> {
      await fs.writeJson(path.join(projectRoot, 'thonnas-journeys.json'), journeys);
    }

    it('discovers a project-root thonnas-journeys.json and reports it clean when fully covered', async () => {
      await writeProjectJourney({
        journeys: [
          {
            id: 'project.journey',
            actor: { type: 'person' },
            scope: 'project',
            steps: [{ id: 's1', description: 'do it' }],
            use_case_ids: ['ProjectFlow'],
            owned_paths: ['components/**'],
            status: 'active',
          },
        ],
      });
      await fs.mkdirp(path.join(projectRoot, 'components'));
      await fs.writeFile(
        path.join(projectRoot, 'components', 'index.ts'),
        '// @usecase ProjectFlow@1.0.0\nexport function run() {}',
        'utf8',
      );
      await writeE2ESpec(projectRoot, 'project.journey', 'project');

      const validator = new JourneyValidator(projectRoot);
      const result = await validator.validate();

      expect(result.journeys.map((r) => r.journey.id)).toContain('project.journey');
      expect(result.findings).toHaveLength(0);
    });

    it('excludes the project-scope unit under --component scoping, includes it unscoped', async () => {
      await writeProjectJourney({
        journeys: [
          {
            id: 'project.journey',
            actor: { type: 'person' },
            scope: 'project',
            steps: [{ id: 's1', description: 'do it' }],
            use_case_ids: ['uc'],
            owned_paths: ['components/**'],
            status: 'draft',
          },
        ],
      });
      await writeComponent({ name: 'some-component' });

      const validator = new JourneyValidator(projectRoot);
      const scoped = await validator.listJourneys({ componentKey: 'some-component' });
      expect(scoped.map((r) => r.journey.id)).not.toContain('project.journey');

      const unscoped = await validator.listJourneys();
      expect(unscoped.map((r) => r.journey.id)).toContain('project.journey');
    });
  });

  describe('resolveE2ESpecPath (Phase 6, AC-14.2)', () => {
    it('resolves the correct convention path per unit kind', () => {
      const componentUnit: JourneyUnit = { kind: 'component', key: 'c', path: '/root/components/c', filterKey: 'c' };
      expect(resolveE2ESpecPath(componentUnit, 'j1')).toBe(
        path.join('/root/components/c', 'test', 'e2e', 'journeys', 'j1.e2e.sh'),
      );

      const moduleUnit: JourneyUnit = { kind: 'module', key: 'm', path: '/root/components/c/modules/m', filterKey: 'm' };
      expect(resolveE2ESpecPath(moduleUnit, 'j1')).toBe(
        path.join('/root/components/c/modules/m', 'test', 'e2e', 'journeys', 'j1.e2e.sh'),
      );

      const libUnit: JourneyUnit = { kind: 'lib', key: 'l', path: '/root/.thonnas/libs/l', filterKey: 'l' };
      expect(resolveE2ESpecPath(libUnit, 'j1')).toBe(
        path.join('/root/.thonnas/libs/l', 'test', 'e2e', 'journeys', 'j1.e2e.sh'),
      );

      const projectUnit: JourneyUnit = { kind: 'project', key: 'root', path: '/root', filterKey: '__project__' };
      expect(resolveE2ESpecPath(projectUnit, 'j1')).toBe(
        path.join('/root', 'project', 'tests', 'e2e', 'journeys', 'j1.e2e.sh'),
      );
    });
  });

  describe('missing-e2e finding (Phase 6, AC-14.3)', () => {
    it('flags an active journey with no e2e spec at its convention path', async () => {
      await writeComponent({
        name: 'no-e2e-component',
        journeys: {
          journeys: [
            {
              id: 'no.e2e.journey',
              actor: { type: 'person' },
              scope: 'component',
              steps: [{ id: 's1', description: 'do it' }],
              use_case_ids: ['CoveredFlow'],
              owned_paths: ['src/**'],
              status: 'active',
            },
          ],
        },
        sourceFiles: {
          'src/index.ts': '// @usecase CoveredFlow@1.0.0\nexport function run() {}',
        },
      });

      const validator = new JourneyValidator(projectRoot);
      const result = await validator.validate();

      const missingE2E = result.findings.filter((f) => f.category === 'missing-e2e');
      expect(missingE2E).toHaveLength(1);
      expect(missingE2E[0].journeyId).toBe('no.e2e.journey');
      expect(missingE2E[0].message).toContain('test');
      expect(missingE2E[0].message).toContain('e2e');
    });

    it('does not flag an active journey once its e2e spec exists', async () => {
      const componentDir = await writeComponent({
        name: 'has-e2e-component',
        journeys: {
          journeys: [
            {
              id: 'has.e2e.journey',
              actor: { type: 'person' },
              scope: 'component',
              steps: [{ id: 's1', description: 'do it' }],
              use_case_ids: ['CoveredFlow'],
              owned_paths: ['src/**'],
              status: 'active',
            },
          ],
        },
        sourceFiles: {
          'src/index.ts': '// @usecase CoveredFlow@1.0.0\nexport function run() {}',
        },
      });
      await writeE2ESpec(componentDir, 'has.e2e.journey');

      const validator = new JourneyValidator(projectRoot);
      const result = await validator.validate();

      expect(result.findings.filter((f) => f.category === 'missing-e2e')).toHaveLength(0);
    });

    it('fires independently of dead-journey — one can fire without the other', async () => {
      // @intent code-annotation coverage (dead-journey) and e2e-test coverage (missing-e2e)
      // are orthogonal signals, not coupled — prove it with a journey missing ONLY the e2e
      // spec (annotation present) in one fixture
      const componentDir = await writeComponent({
        name: 'e2e-only-missing',
        journeys: {
          journeys: [
            {
              id: 'annotated.but.no.e2e',
              actor: { type: 'person' },
              scope: 'component',
              steps: [{ id: 's1', description: 'do it' }],
              use_case_ids: ['AnnotatedFlow'],
              owned_paths: ['src/**'],
              status: 'active',
            },
          ],
        },
        sourceFiles: {
          'src/index.ts': '// @usecase AnnotatedFlow@1.0.0\nexport function run() {}',
        },
      });
      void componentDir;

      const validator = new JourneyValidator(projectRoot);
      const result = await validator.validate();

      expect(result.findings.filter((f) => f.category === 'dead-journey')).toHaveLength(0);
      expect(result.findings.filter((f) => f.category === 'missing-e2e')).toHaveLength(1);
    });
  });


  // FEAT-001 P2 — feature members (AC-14.1, AC-14.2, AC-14.3, AC-14.4, AC-7.2, AC-7.3). Each negative case mirrors a
  // `dynamic-params.registry.spec.ts` case in @thonnas/contracts so the CLI and the lib can be diffed.
  describe('feature checks (FEAT-001 P2)', () => {
    const featureJourney = (id: string, extra: Record<string, unknown>) => ({
      id,
      actor: { type: 'person' },
      scope: 'component',
      steps: [{ id: 's1', description: 'x' }],
      use_case_ids: ['FeatureFlow'],
      owned_paths: ['src/**'],
      status: 'draft',
      ...extra,
    });
    const codes = new Set(['feature-key-grammar', 'step-feature-not-in-journey', 'feature-default-conflict']);
    const featureFindings = (result: Awaited<ReturnType<JourneyValidator['validate']>>) =>
      result.findings.filter((f) => codes.has(f.category));

    it('is clean for bare, object and mixed members, same key on two journeys (one default), equal defaults on two units', async () => {
      await writeComponent({
        name: 'feature-a',
        journeys: {
          journeys: [
            featureJourney('a.one', { features: ['checkout_redesign', { key: 'promo_banner', default_enabled: true, description: 'd' }] }),
            featureJourney('a.two', { features: ['promo_banner', { key: 'search_v2', default_enabled: false }] }),
          ],
        },
      });
      await writeComponent({
        name: 'feature-b',
        journeys: { journeys: [featureJourney('b.one', { features: [{ key: 'search_v2', default_enabled: false }] })] },
      });
      const result = await new JourneyValidator(projectRoot).validate();
      expect(featureFindings(result)).toEqual([]);
    });

    it('is clean when step.feature is listed in the journey', async () => {
      await writeComponent({
        name: 'feature-step-ok',
        journeys: {
          journeys: [
            featureJourney('s.ok', {
              features: ['promo_banner'],
              steps: [{ id: 'show', description: 'x', feature: 'promo_banner' }],
            }),
          ],
        },
      });
      const result = await new JourneyValidator(projectRoot).validate();
      expect(featureFindings(result)).toEqual([]);
    });

    it('reports feature-key-grammar with the journey id for a bad features[] key (AC-14.1)', async () => {
      await writeComponent({
        name: 'feature-grammar',
        journeys: { journeys: [featureJourney('g.bad', { features: ['Checkout'] })] },
      });
      const result = await new JourneyValidator(projectRoot).validate();
      const grammar = result.findings.filter((f) => f.category === 'feature-key-grammar');
      expect(grammar).toHaveLength(1);
      expect(grammar[0].journeyId).toBe('g.bad');
      expect(grammar[0].stepId).toBeUndefined();
      expect(grammar[0].message).toContain('"Checkout"');
      // the same path is not also reported as a plain schema finding
      expect(result.findings.filter((f) => f.category === 'schema' && f.message.includes('features.0'))).toEqual([]);
    });

    it('reports feature-key-grammar with journey and step ids for a bad step.feature (AC-14.1)', async () => {
      await writeComponent({
        name: 'feature-step-grammar',
        journeys: {
          journeys: [
            featureJourney('g.step', {
              features: ['promo_banner'],
              steps: [{ id: 'show', description: 'x', feature: 'a__b' }],
            }),
          ],
        },
      });
      const result = await new JourneyValidator(projectRoot).validate();
      const grammar = result.findings.filter((f) => f.category === 'feature-key-grammar');
      expect(grammar).toHaveLength(1);
      expect(grammar[0].journeyId).toBe('g.step');
      expect(grammar[0].stepId).toBe('show');
    });

    it('reports step-feature-not-in-journey naming journey and step (AC-14.2)', async () => {
      await writeComponent({
        name: 'feature-step-missing',
        journeys: {
          journeys: [
            featureJourney('m.one', {
              features: ['checkout_redesign'],
              steps: [{ id: 'show', description: 'x', feature: 'promo_banner' }],
            }),
          ],
        },
      });
      const result = await new JourneyValidator(projectRoot).validate();
      const missing = result.findings.filter((f) => f.category === 'step-feature-not-in-journey');
      expect(missing).toHaveLength(1);
      expect(missing[0]).toMatchObject({ journeyId: 'm.one', stepId: 'show' });
      expect(missing[0].message).toContain('"promo_banner"');
    });

    it('reports feature-default-conflict naming both journey ids and units (AC-14.3, AC-7.3)', async () => {
      await writeComponent({
        name: 'feature-c',
        journeys: { journeys: [featureJourney('c.one', { features: [{ key: 'checkout_redesign', default_enabled: true }] })] },
      });
      await writeComponent({
        name: 'feature-d',
        journeys: { journeys: [featureJourney('d.one', { features: [{ key: 'checkout_redesign', default_enabled: false }] })] },
      });
      const result = await new JourneyValidator(projectRoot).validate();
      const conflicts = result.findings.filter((f) => f.category === 'feature-default-conflict');
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0].message).toContain('"c.one"');
      expect(conflicts[0].message).toContain('"d.one"');
      expect(conflicts[0].message).toContain('@thonnas/feature-c');
      expect(conflicts[0].message).toContain('@thonnas/feature-d');
      expect(conflicts[0]).toMatchObject({ journeyId: 'd.one', relatedJourneyId: 'c.one' });
      expect(conflicts[0].relatedFile).toContain('feature-c');
    });

    it('reports one pair finding per disagreeing journey for a three-way conflict', async () => {
      await writeComponent({
        name: 'feature-three',
        journeys: {
          journeys: [
            featureJourney('t.one', { features: [{ key: 'search_v2', default_enabled: true }] }),
            featureJourney('t.two', { features: [{ key: 'search_v2', default_enabled: false }] }),
            featureJourney('t.three', { features: [{ key: 'search_v2', default_enabled: false }] }),
          ],
        },
      });
      const result = await new JourneyValidator(projectRoot).validate();
      expect(result.findings.filter((f) => f.category === 'feature-default-conflict')).toHaveLength(2);
    });

    it('produces none of the three codes for a journeys file without features (AC-14.4)', async () => {
      await writeComponent({
        name: 'feature-none',
        journeys: { journeys: [featureJourney('n.one', {})] },
      });
      const result = await new JourneyValidator(projectRoot).validate();
      expect(featureFindings(result)).toEqual([]);
    });

    it('exposes the pure checks for direct use', () => {
      const unit: JourneyUnit = { kind: 'component', key: 'u', path: projectRoot, filterKey: 'u' };
      const records = [
        { unit, journey: { ...featureJourney('p.one', { features: [{ key: 'k_one', default_enabled: true }] }) } },
        { unit, journey: { ...featureJourney('p.two', { features: ['k_one', { key: 'k_two', default_enabled: false }] }) } },
      ] as unknown as Parameters<typeof checkFeatureDefaultConflicts>[0];
      expect(checkFeatureDefaultConflicts(records)).toEqual([]);
      expect(checkStepFeatures(records)).toEqual([]);
    });
  });
});

