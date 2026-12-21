/**
 * strategy-resolution-cli tests — mocks ConfigManager (prompter_type), the AI
 * recommendation call, and inquirer so tech/vibe branching is testable without
 * a real host AI provider or a real terminal.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import inquirer from 'inquirer';
import { ComponentRegistry } from '../../config/discovery/component-registry';
import { resolveStrategyRequirements } from '../strategy-resolution-cli';
import { readStrategyMapping } from '../strategy-mapping';
import { getAiStrategyRecommendation } from '../strategy-resolution-ai';
import { ConfigManager } from '../config-manager';

jest.mock('inquirer');
jest.mock('../strategy-resolution-ai');
jest.mock('../config-manager');
jest.mock('../../config/discovery/component-registry', () => {
  // @intent Class static methods aren't enumerable, so spreading the class loses them -- name them explicitly.
  const actual = jest.requireActual('../../config/discovery/component-registry');
  return { ...actual, ComponentRegistry: { fromEntries: actual.ComponentRegistry.fromEntries, load: jest.fn() } };
});

const mockedInquirer = inquirer as jest.Mocked<typeof inquirer>;
const mockedGetRecommendation = getAiStrategyRecommendation as jest.MockedFunction<
  typeof getAiStrategyRecommendation
>;
const mockedConfigManager = ConfigManager as jest.Mocked<typeof ConfigManager>;
const mockedComponentRegistry = ComponentRegistry as jest.Mocked<typeof ComponentRegistry>;

describe('resolveStrategyRequirements', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `thonnas-strategy-cli-test-${Date.now()}`);
    await fs.ensureDir(tempDir);
    jest.clearAllMocks();
  });

  afterEach(async () => {
    if (await fs.pathExists(tempDir)) {
      await fs.remove(tempDir);
    }
  });

  const registryWithAmbiguity = () =>
    ComponentRegistry.fromEntries([
      {
        key: 'api-nest',
        packageName: '@thonnas/api-nest',
        componentType: 'api',
        directory: '/repo/components/api-nest',
        aliases: new Set(),
        dependenciesOneOf: {},
        requiresStrategies: [{ purpose: 'database.transactional.document', strategy: 'database.transactional.document' }],
      },
      {
        key: 'dbt-mongo',
        packageName: '@thonnas/dbt-mongo',
        componentType: 'dbt',
        directory: '/repo/components/dbt-mongo',
        aliases: new Set(),
        dependenciesOneOf: {},
        implementsStrategies: ['database.transactional.document'],
      },
      {
        key: 'dbt-mongo-atlas',
        packageName: '@thonnas/dbt-mongo-atlas',
        componentType: 'dbt',
        directory: '/repo/components/dbt-mongo-atlas',
        aliases: new Set(),
        dependenciesOneOf: {},
        implementsStrategies: ['database.transactional.document'],
      },
    ]);

  it('tech mode: prompts the user and records resolvedBy "user"', async () => {
    mockedComponentRegistry.load.mockResolvedValue(registryWithAmbiguity());
    mockedConfigManager.loadPreferences.mockResolvedValue({ prompter_type: 'tech' } as never);
    mockedGetRecommendation.mockResolvedValue({ pick: 'dbt-mongo-atlas', reasoning: 'Atlas has better backups.' });
    mockedInquirer.prompt.mockResolvedValue({ choice: 'dbt-mongo-atlas' } as never);

    const summary = await resolveStrategyRequirements(tempDir);

    expect(summary.resolvedCount).toBe(1);
    const mapping = await readStrategyMapping(tempDir);
    expect(mapping.resolutions).toHaveLength(1);
    expect(mapping.resolutions[0]).toMatchObject({
      resolvedTo: 'dbt-mongo-atlas',
      resolvedBy: 'user',
      reasoning: 'Atlas has better backups.',
    });
    expect(mockedInquirer.prompt).toHaveBeenCalledTimes(1);
  });

  it('vibe mode: never prompts, records resolvedBy "ai"', async () => {
    mockedComponentRegistry.load.mockResolvedValue(registryWithAmbiguity());
    mockedConfigManager.loadPreferences.mockResolvedValue({ prompter_type: 'vibe' } as never);
    mockedGetRecommendation.mockResolvedValue({ pick: 'dbt-mongo', reasoning: 'Already used elsewhere in the project.' });

    const summary = await resolveStrategyRequirements(tempDir);

    expect(summary.resolvedCount).toBe(1);
    const mapping = await readStrategyMapping(tempDir);
    expect(mapping.resolutions[0]).toMatchObject({
      resolvedTo: 'dbt-mongo',
      resolvedBy: 'ai',
      reasoning: 'Already used elsewhere in the project.',
    });
    expect(mockedInquirer.prompt).not.toHaveBeenCalled();
  });

  it('vibe mode falls back deterministically, with an honest reasoning note, when no host AI provider is available', async () => {
    mockedComponentRegistry.load.mockResolvedValue(registryWithAmbiguity());
    mockedConfigManager.loadPreferences.mockResolvedValue({ prompter_type: 'vibe' } as never);
    mockedGetRecommendation.mockResolvedValue(undefined);

    const summary = await resolveStrategyRequirements(tempDir);

    expect(summary.resolvedCount).toBe(1);
    const mapping = await readStrategyMapping(tempDir);
    expect(mapping.resolutions[0].resolvedBy).toBe('ai');
    expect(mapping.resolutions[0].reasoning).toMatch(/no host ai provider was available/i);
    expect(mapping.resolutions[0].reasoning).toMatch(/review this choice manually/i);
  });

  it('--yes overrides tech mode: never prompts, even when prompter_type is "tech"', async () => {
    mockedComponentRegistry.load.mockResolvedValue(registryWithAmbiguity());
    mockedConfigManager.loadPreferences.mockResolvedValue({ prompter_type: 'tech' } as never);
    mockedGetRecommendation.mockResolvedValue({ pick: 'dbt-mongo', reasoning: 'Unattended install picked this.' });

    const summary = await resolveStrategyRequirements(tempDir, { yes: true });

    expect(summary.resolvedCount).toBe(1);
    const mapping = await readStrategyMapping(tempDir);
    expect(mapping.resolutions[0]).toMatchObject({ resolvedTo: 'dbt-mongo', resolvedBy: 'ai' });
    expect(mockedInquirer.prompt).not.toHaveBeenCalled();
  });

  it('is idempotent: a second run with no new candidates does not re-resolve or re-prompt', async () => {
    mockedComponentRegistry.load.mockResolvedValue(registryWithAmbiguity());
    mockedConfigManager.loadPreferences.mockResolvedValue({ prompter_type: 'tech' } as never);
    mockedGetRecommendation.mockResolvedValue({ pick: 'dbt-mongo', reasoning: 'test' });
    mockedInquirer.prompt.mockResolvedValue({ choice: 'dbt-mongo' } as never);

    await resolveStrategyRequirements(tempDir);
    const secondRun = await resolveStrategyRequirements(tempDir);

    expect(secondRun.resolvedCount).toBe(0);
    expect(mockedInquirer.prompt).toHaveBeenCalledTimes(1);
  });

  it('reports gaps without attempting to resolve them', async () => {
    mockedComponentRegistry.load.mockResolvedValue(
      ComponentRegistry.fromEntries([
        {
          key: 'api-nest',
          packageName: '@thonnas/api-nest',
          componentType: 'api',
          directory: '/repo/components/api-nest',
          aliases: new Set(),
          dependenciesOneOf: {},
          requiresStrategies: [{ purpose: 'nothing.implements.this', strategy: 'nothing.implements.this' }],
        },
      ]),
    );
    mockedConfigManager.loadPreferences.mockResolvedValue({ prompter_type: 'tech' } as never);

    const summary = await resolveStrategyRequirements(tempDir);

    expect(summary.gaps).toHaveLength(1);
    expect(summary.resolvedCount).toBe(0);
    expect(mockedInquirer.prompt).not.toHaveBeenCalled();
  });
});

