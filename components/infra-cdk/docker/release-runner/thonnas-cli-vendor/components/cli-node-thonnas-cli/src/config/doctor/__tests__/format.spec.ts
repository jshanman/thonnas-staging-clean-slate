import { describe, expect, it } from '@jest/globals';
import { formatTerminal } from '../format';
import { emptySummary, type DoctorReport } from '../types';

describe('formatTerminal', () => {
  it('lists scripts, guide paths for fail/missing, and a summary', () => {
    const summary = emptySummary();
    summary.fail = 1;
    summary.missing = 1;
    const report: DoctorReport = {
      schemaVersion: 1,
      env: 'beta',
      nonInteractive: false,
      summary,
      results: [
        { name: 'A', scope: 'svc', kind: 'secret', required: true, status: 'fail', message: 'bad', guide: 'c/svc/docs/a.md', verifyScript: 'c/svc/v.js' },
        { name: 'B', scope: 'svc', kind: 'secret', required: true, status: 'missing', guide: 'c/svc/docs/b.md' },
      ],
    };
    const text = formatTerminal(report);
    expect(text).toContain('env: beta');
    expect(text).toContain('svc: c/svc/v.js');
    expect(text).toContain('Guide: c/svc/docs/a.md');
    expect(text).toContain('Guide: c/svc/docs/b.md');
    expect(text).toContain('1 fail, 1 missing');
  });
  it('says so when nothing needs checking', () => {
    expect(formatTerminal({ schemaVersion: 1, env: 'development', nonInteractive: true, results: [], summary: emptySummary() })).toContain('No user-provided values');
  });
});

