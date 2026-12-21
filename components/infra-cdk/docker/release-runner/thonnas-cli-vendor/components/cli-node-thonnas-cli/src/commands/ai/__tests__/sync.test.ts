import { AiSyncCommand } from '../sync';
import { OutputFormatter } from '../../../lib/output-formatter';
import { parseRulesyncTargets, runAiRulesync } from '../../../lib/ai-sync/rulesync-runner';

jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/ai-sync/rulesync-runner');

const mockedRunAiRulesync = runAiRulesync as jest.MockedFunction<typeof runAiRulesync>;
const mockedParseRulesyncTargets = parseRulesyncTargets as jest.MockedFunction<typeof parseRulesyncTargets>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;

describe('AiSyncCommand', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;
    mockedParseRulesyncTargets.mockReturnValue(undefined);
    mockedRunAiRulesync.mockResolvedValue({
      targets: ['agentsmd', 'cursor'],
      aggregation: {
        scope: 'project',
        excludedLibs: [],
        tempRoot: '/tmp/rulesync',
        rulesyncRoot: '/tmp/rulesync/.rulesync',
        sources: [],
        warnings: [],
        generated: {
          componentRegistryPath: '',
          moduleRegistryPath: '',
          libRegistryPath: '',
          strategyRegistryPath: '',
        },
      },
      rulesync: {
        rulesCount: 0,
        commandsCount: 0,
        subagentsCount: 0,
        skillsCount: 0,
      },
    });
    (mockedOutput.success as jest.Mock).mockImplementation(() => {});
  });

  afterEach(() => {
    process.exitCode = undefined as unknown as number;
  });

  it('reports effective default targets in non-json output', async () => {
    const cmd = new AiSyncCommand({ projectRoot: '/project', yes: true }, {});

    await cmd.execute();

    expect(mockedRunAiRulesync).toHaveBeenCalledWith(expect.objectContaining({
      projectRoot: '/project',
      targets: undefined,
    }));
    expect(mockedOutput.success).toHaveBeenCalledWith('AI workflow files synced', expect.objectContaining({
      targets: 'agentsmd,cursor',
    }));
  });
});

