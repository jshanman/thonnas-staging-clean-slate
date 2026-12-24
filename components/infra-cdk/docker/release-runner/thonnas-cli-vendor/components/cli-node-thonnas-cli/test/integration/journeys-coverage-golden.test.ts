/**
 * Golden `journeys coverage --json` output on the deterministic fixture (FEAT-015 AC-4.5, NFR-2).
 * `generated_at` is stripped. Regenerate only deliberately with UPDATE_GOLDEN=1.
 */

import { JourneysCoverageCommand } from '../../src/commands/journeys/coverage';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { createCoverageFixture } from '../helpers/coverage-fixture';

const GOLDEN = path.join(__dirname, '..', 'fixtures', 'journeys-golden', 'coverage.golden.json');

jest.setTimeout(60000);

describe('journeys coverage golden', () => {
  it('matches the committed golden output', async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'journeys-coverage-golden-')));
    const originalCwd = process.cwd();
    try {
      await createCoverageFixture(root);
      process.chdir(root);
      const lines: string[] = [];
      jest.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' ')));
      await new JourneysCoverageCommand({ projectRoot: root, json: true }).execute();
      jest.restoreAllMocks();
      const report = JSON.parse(lines[lines.length - 1]);
      report.generated_at = '<GENERATED_AT>';
      // summary.name is the temp dir basename
      report.summary.name = '<ROOT>';
      for (const unit of report.units) if (unit.kind === 'project') unit.name = '<ROOT>';
      const actual = JSON.stringify(report, null, 2) + '\n';
      if (process.env.UPDATE_GOLDEN === '1') {
        fs.mkdirpSync(path.dirname(GOLDEN));
        fs.writeFileSync(GOLDEN, actual, 'utf8');
        return;
      }
      expect(actual.replace(/\r\n/g, '\n')).toBe(fs.readFileSync(GOLDEN, 'utf8').replace(/\r\n/g, '\n'));
    } finally {
      process.chdir(originalCwd);
      process.exitCode = undefined;
      await fs.remove(root);
    }
  });
});

