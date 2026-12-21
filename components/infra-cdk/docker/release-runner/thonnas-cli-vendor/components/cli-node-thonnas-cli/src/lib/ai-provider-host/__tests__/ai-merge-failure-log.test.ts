import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  formatAiMergeFailureLogLine,
  writeAiMergeFailureArtifacts,
} from '../ai-merge-failure-log';

describe('ai-merge-failure-log', () => {
  it('writes meta + response artifacts under .thonnas/tmp/ai-merge-failures', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'merge-fail-log-'));
    try {
      const artifacts = await writeAiMergeFailureArtifacts({
        projectRoot,
        filePath: 'components/web-angular/src/app/bootstrap/installed-modules.ts',
        useCase: 'patch_merge',
        model: 'gemma4:latest',
        error: 'AI returned empty merge response',
        rawResponse: 'RAW MODEL BODY',
      });
      expect(await fs.pathExists(artifacts.metaPath)).toBe(true);
      expect(artifacts.responsePath).toBeTruthy();
      expect(await fs.readFile(artifacts.responsePath!, 'utf-8')).toBe('RAW MODEL BODY');
      const meta = await fs.readFile(artifacts.metaPath, 'utf-8');
      expect(meta).toContain('gemma4:latest');
      expect(meta).toContain('patch_merge');
      expect(meta).toContain('AI returned empty merge response');
    } finally {
      await fs.remove(projectRoot);
    }
  });

  it('formats a non-empty Logger.error line even when error is blank', () => {
    const line = formatAiMergeFailureLogLine('a.ts', '  ', undefined, 'm1');
    expect(line).toContain('a.ts');
    expect(line).toContain('model=m1');
    expect(line).toContain('(no error message)');
  });
});

