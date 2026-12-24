import { Logger } from '@nestjs/common';
import { NestThonnasLoggerAdapter } from './nest-thonnas-logger.adapter';

describe('NestThonnasLoggerAdapter', () => {
  let adapter: NestThonnasLoggerAdapter;
  let logSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    adapter = new NestThonnasLoggerAdapter();
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('should delegate info to Nest Logger', () => {
    adapter.info('hello', { k: 1 });
    expect(logSpy).toHaveBeenCalled();
    expect(String(logSpy.mock.calls[0][0])).toContain('hello');
  });

  it('should delegate error to Nest Logger', () => {
    adapter.error('bad', { code: 'e1' });
    expect(errorSpy).toHaveBeenCalled();
  });
});

