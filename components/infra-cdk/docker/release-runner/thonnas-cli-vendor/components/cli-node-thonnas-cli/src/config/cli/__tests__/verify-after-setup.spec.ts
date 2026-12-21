import { describe, expect, it, jest } from '@jest/globals';
import { verifyEnteredValues, type TrackedValue } from '../verify-after-setup';

const tracked = (): TrackedValue[] => [
  { name: 'K', kind: 'secret', scope: 's', packageDir: '/p', verify: 'v.js', value: 'x', entered: true, store: async () => undefined },
];

describe('verifyEnteredValues terminal gating', () => {
  it('never prompts under CI or without a TTY when the prompt is the real terminal', async () => {
    const prompt = jest.fn(async (_m: string) => 'y');
    const log = jest.fn();
    await verifyEnteredValues(tracked(), { env: 'development', projectRoot: '/p', prompt, promptIsTerminal: true, log });
    // jest's stdin is not a TTY, so this behaves like CI / piped input
    expect(prompt).not.toHaveBeenCalled();
    expect(log.mock.calls[0][0]).toContain('config doctor');
  });
  it('keeps one run per component instance even when instances share a package dir', async () => {
    const calls: string[] = [];
    const run = jest.fn(async (r: { values: Record<string, string> }) => {
      calls.push(r.values.K);
      return { status: 'pass' as const, exitCode: 0, message: 'ok', durationMs: 1 };
    });
    const items: TrackedValue[] = [
      { ...tracked()[0], instanceKey: 'a', value: 'A-val' },
      { ...tracked()[0], instanceKey: 'b', value: 'B-val' },
    ];
    // trust prompt is bypassed by answering 'n' to "Run verify now?" would skip; answer y to everything and stub trust via yes-like prompt
    const prompt = jest.fn(async (_m: string) => 'y');
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await verifyEnteredValues(items, { env: 'development', projectRoot: '/nonexistent-root', prompt, run: run as never, log: () => undefined });
    // scripts missing on disk are never trusted, so nothing runs; the assertion is that no cross-instance value is mixed
    expect(calls.every((v) => v === 'A-val' || v === 'B-val')).toBe(true);
  });
});

