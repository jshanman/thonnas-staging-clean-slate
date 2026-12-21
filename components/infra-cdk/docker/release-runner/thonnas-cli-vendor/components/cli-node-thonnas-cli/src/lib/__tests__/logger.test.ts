/**
 * Logger unit tests
 */

import { Logger, LogLevel } from '../logger';
import { mockConsole, mockEnv } from '../../../test/setup';

describe('Logger', () => {
  let consoleMocks: ReturnType<typeof mockConsole>;

  beforeEach(() => {
    consoleMocks = mockConsole();
    Logger.setLevel(LogLevel.INFO);
    Logger.setColors(true);
  });

  describe('setLevel', () => {
    it('should set log level to ERROR', () => {
      Logger.setLevel(LogLevel.ERROR);
      expect(Logger.getLevel()).toBe(LogLevel.ERROR);
    });

    it('should set log level to WARN', () => {
      Logger.setLevel(LogLevel.WARN);
      expect(Logger.getLevel()).toBe(LogLevel.WARN);
    });

    it('should set log level to INFO', () => {
      Logger.setLevel(LogLevel.INFO);
      expect(Logger.getLevel()).toBe(LogLevel.INFO);
    });

    it('should set log level to VERBOSE', () => {
      Logger.setLevel(LogLevel.VERBOSE);
      expect(Logger.getLevel()).toBe(LogLevel.VERBOSE);
    });

    it('should set log level to DEBUG', () => {
      Logger.setLevel(LogLevel.DEBUG);
      expect(Logger.getLevel()).toBe(LogLevel.DEBUG);
    });
  });

  describe('error', () => {
    it('should log error messages', () => {
      Logger.error('Test error');
      expect(consoleMocks.error).toHaveBeenCalledTimes(1);
      expect(consoleMocks.error).toHaveBeenCalledWith(
        expect.stringContaining('ERROR: Test error')
      );
    });

    it('should log error even when level is ERROR', () => {
      Logger.setLevel(LogLevel.ERROR);
      Logger.error('Test error');
      expect(consoleMocks.error).toHaveBeenCalledTimes(1);
    });

    it('should include emoji in error messages when colors enabled', () => {
      Logger.error('Test error');
      expect(consoleMocks.error).toHaveBeenCalledWith(
        expect.stringContaining('❌')
      );
    });
  });

  describe('warn', () => {
    it('should log warning messages', () => {
      Logger.warn('Test warning');
      expect(consoleMocks.warn).toHaveBeenCalledTimes(1);
      expect(consoleMocks.warn).toHaveBeenCalledWith(
        expect.stringContaining('WARN: Test warning')
      );
    });

    it('should not log warning when level is ERROR', () => {
      Logger.setLevel(LogLevel.ERROR);
      Logger.warn('Test warning');
      expect(consoleMocks.warn).not.toHaveBeenCalled();
    });

    it('should include emoji in warning messages when colors enabled', () => {
      Logger.warn('Test warning');
      expect(consoleMocks.warn).toHaveBeenCalledWith(
        expect.stringContaining('⚠️')
      );
    });
  });

  describe('info', () => {
    it('should log info messages', () => {
      Logger.info('Test info');
      expect(consoleMocks.log).toHaveBeenCalledTimes(1);
      expect(consoleMocks.log).toHaveBeenCalledWith(
        expect.stringContaining('Test info')
      );
    });

    it('should not log info when level is WARN', () => {
      Logger.setLevel(LogLevel.WARN);
      Logger.info('Test info');
      expect(consoleMocks.log).not.toHaveBeenCalled();
    });

    it('should include emoji in info messages when colors enabled', () => {
      Logger.info('Test info');
      expect(consoleMocks.log).toHaveBeenCalledWith(
        expect.stringContaining('ℹ️')
      );
    });
  });

  describe('success', () => {
    it('should log success messages', () => {
      Logger.success('Test success');
      expect(consoleMocks.log).toHaveBeenCalledTimes(1);
      expect(consoleMocks.log).toHaveBeenCalledWith(
        expect.stringContaining('✓ Test success')
      );
    });

    it('should not log success when level is WARN', () => {
      Logger.setLevel(LogLevel.WARN);
      Logger.success('Test success');
      expect(consoleMocks.log).not.toHaveBeenCalled();
    });
  });

  describe('verbose', () => {
    it('should log verbose messages when level is VERBOSE', () => {
      Logger.setLevel(LogLevel.VERBOSE);
      Logger.verbose('Test verbose');
      expect(consoleMocks.log).toHaveBeenCalledTimes(1);
      expect(consoleMocks.log).toHaveBeenCalledWith(
        expect.stringContaining('[VERBOSE] Test verbose')
      );
    });

    it('should not log verbose when level is INFO', () => {
      Logger.setLevel(LogLevel.INFO);
      Logger.verbose('Test verbose');
      expect(consoleMocks.log).not.toHaveBeenCalled();
    });

    it('should log verbose when level is DEBUG', () => {
      Logger.setLevel(LogLevel.DEBUG);
      Logger.verbose('Test verbose');
      expect(consoleMocks.log).toHaveBeenCalledTimes(1);
    });
  });

  describe('debug', () => {
    it('should log debug messages when level is DEBUG', () => {
      Logger.setLevel(LogLevel.DEBUG);
      Logger.debug('Test debug');
      expect(consoleMocks.log).toHaveBeenCalledTimes(1);
      expect(consoleMocks.log).toHaveBeenCalledWith(
        expect.stringContaining('[DEBUG] Test debug')
      );
    });

    it('should not log debug when level is VERBOSE', () => {
      Logger.setLevel(LogLevel.VERBOSE);
      Logger.debug('Test debug');
      expect(consoleMocks.log).not.toHaveBeenCalled();
    });

    it('should log debug with data object', () => {
      Logger.setLevel(LogLevel.DEBUG);
      const data = { key: 'value', number: 42 };
      Logger.debug('Test debug', data);
      expect(consoleMocks.log).toHaveBeenCalledTimes(2);
      expect(consoleMocks.log).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining('[DEBUG] Test debug')
      );
      expect(consoleMocks.log).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('"key": "value"')
      );
    });

    it('should format data object as JSON', () => {
      Logger.setLevel(LogLevel.DEBUG);
      Logger.debug('Test', { nested: { value: 123 } });
      expect(consoleMocks.log).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('nested')
      );
    });

    it('should handle non-object data', () => {
      Logger.setLevel(LogLevel.DEBUG);
      Logger.debug('Test', 'string data');
      expect(consoleMocks.log).toHaveBeenCalledTimes(2);
      expect(consoleMocks.log).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('string data')
      );
    });
  });

  describe('color support', () => {
    it('should disable colors when NO_COLOR is set', () => {
      const restore = mockEnv({ NO_COLOR: '1' });
      
      // Clear module cache to get fresh instance
      jest.resetModules();
      const { Logger: TestLogger } = require('../logger');
      const testConsoleMocks = mockConsole();
      
      TestLogger.error('Test');
      expect(testConsoleMocks.error).toHaveBeenCalledWith(
        expect.not.stringContaining('\u001b[') // No ANSI codes
      );
      
      restore();
    });

    it('should disable colors when setColors(false) is called', () => {
      Logger.setColors(false);
      Logger.error('Test error');
      expect(consoleMocks.error).toHaveBeenCalledWith('ERROR: Test error');
    });

    it('should enable colors when setColors(true) is called', () => {
      Logger.setColors(false);
      Logger.setColors(true);
      Logger.error('Test error');
      expect(consoleMocks.error).toHaveBeenCalledWith(
        expect.stringContaining('❌')
      );
    });
  });

  describe('log level filtering', () => {
    it('should only show ERROR when level is ERROR', () => {
      Logger.setLevel(LogLevel.ERROR);
      Logger.error('error');
      Logger.warn('warn');
      Logger.info('info');
      Logger.verbose('verbose');
      Logger.debug('debug');

      expect(consoleMocks.error).toHaveBeenCalledTimes(1);
      expect(consoleMocks.warn).not.toHaveBeenCalled();
      expect(consoleMocks.log).not.toHaveBeenCalled();
    });

    it('should show ERROR and WARN when level is WARN', () => {
      Logger.setLevel(LogLevel.WARN);
      Logger.error('error');
      Logger.warn('warn');
      Logger.info('info');
      Logger.verbose('verbose');
      Logger.debug('debug');

      expect(consoleMocks.error).toHaveBeenCalledTimes(1);
      expect(consoleMocks.warn).toHaveBeenCalledTimes(1);
      expect(consoleMocks.log).not.toHaveBeenCalled();
    });

    it('should show all except verbose and debug when level is INFO', () => {
      Logger.setLevel(LogLevel.INFO);
      Logger.error('error');
      Logger.warn('warn');
      Logger.info('info');
      Logger.verbose('verbose');
      Logger.debug('debug');

      expect(consoleMocks.error).toHaveBeenCalledTimes(1);
      expect(consoleMocks.warn).toHaveBeenCalledTimes(1);
      expect(consoleMocks.log).toHaveBeenCalledTimes(1);
    });

    it('should show all except debug when level is VERBOSE', () => {
      Logger.setLevel(LogLevel.VERBOSE);
      Logger.error('error');
      Logger.warn('warn');
      Logger.info('info');
      Logger.verbose('verbose');
      Logger.debug('debug');

      expect(consoleMocks.error).toHaveBeenCalledTimes(1);
      expect(consoleMocks.warn).toHaveBeenCalledTimes(1);
      expect(consoleMocks.log).toHaveBeenCalledTimes(2); // info + verbose
    });

    it('should show all messages when level is DEBUG', () => {
      Logger.setLevel(LogLevel.DEBUG);
      Logger.error('error');
      Logger.warn('warn');
      Logger.info('info');
      Logger.verbose('verbose');
      Logger.debug('debug');

      expect(consoleMocks.error).toHaveBeenCalledTimes(1);
      expect(consoleMocks.warn).toHaveBeenCalledTimes(1);
      expect(consoleMocks.log).toHaveBeenCalledTimes(3); // info + verbose + debug
    });
  });
});


