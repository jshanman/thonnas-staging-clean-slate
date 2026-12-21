import { applyGlobalLogLevel } from '../cli-output-options';
import { Logger, LogLevel } from '../logger';

describe('applyGlobalLogLevel', () => {
  const prev = Logger.getLevel();

  afterEach(() => {
    Logger.setLevel(prev);
  });

  it('sets DEBUG for --debug before command work', () => {
    Logger.setLevel(LogLevel.INFO);
    applyGlobalLogLevel({ debug: true });
    expect(Logger.getLevel()).toBe(LogLevel.DEBUG);
  });

  it('sets VERBOSE for --verbose', () => {
    Logger.setLevel(LogLevel.INFO);
    applyGlobalLogLevel({ verbose: true });
    expect(Logger.getLevel()).toBe(LogLevel.VERBOSE);
  });

  it('sets WARN for --quiet', () => {
    Logger.setLevel(LogLevel.INFO);
    applyGlobalLogLevel({ quiet: true });
    expect(Logger.getLevel()).toBe(LogLevel.WARN);
  });
});

