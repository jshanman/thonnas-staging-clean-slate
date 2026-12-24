/**
 * Output Formatter unit tests
 */

import { OutputFormatter } from '../output-formatter';
import { mockConsole, mockEnv } from '../../../test/setup';

describe('OutputFormatter', () => {
  let consoleMocks: ReturnType<typeof mockConsole>;

  beforeEach(() => {
    consoleMocks = mockConsole();
    OutputFormatter.setFormat({ json: false });
  });

  describe('setFormat', () => {
    it('should enable JSON mode', () => {
      OutputFormatter.setFormat({ json: true });
      expect(OutputFormatter.isJsonMode()).toBe(true);
    });

    it('should disable JSON mode', () => {
      OutputFormatter.setFormat({ json: true });
      OutputFormatter.setFormat({ json: false });
      expect(OutputFormatter.isJsonMode()).toBe(false);
    });
  });

  describe('success - text mode', () => {
    it('should output success message in text mode', () => {
      OutputFormatter.success('Operation completed');
      expect(consoleMocks.log).toHaveBeenCalledTimes(1);
      expect(consoleMocks.log).toHaveBeenCalledWith(
        expect.stringContaining('✓ Operation completed')
      );
    });

    it('should output success with data in text mode', () => {
      OutputFormatter.success('Operation completed', { result: 'ok' });
      expect(consoleMocks.log).toHaveBeenCalledTimes(2);
      expect(consoleMocks.log).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining('✓ Operation completed')
      );
      expect(consoleMocks.log).toHaveBeenNthCalledWith(
        2,
        { result: 'ok' }
      );
    });
  });

  describe('success - JSON mode', () => {
    beforeEach(() => {
      OutputFormatter.setFormat({ json: true });
    });

    it('should output success in JSON format', () => {
      OutputFormatter.success('Operation completed');
      expect(consoleMocks.log).toHaveBeenCalledTimes(1);
      
      const output = consoleMocks.log.mock.calls[0][0];
      const parsed = JSON.parse(output);
      
      expect(parsed.status).toBe('success');
      expect(parsed.message).toBe('Operation completed');
    });

    it('should include data in JSON output', () => {
      OutputFormatter.success('Operation completed', { result: 'ok', count: 5 });
      
      const output = consoleMocks.log.mock.calls[0][0];
      const parsed = JSON.parse(output);
      
      expect(parsed.status).toBe('success');
      expect(parsed.message).toBe('Operation completed');
      expect(parsed.data).toEqual({ result: 'ok', count: 5 });
    });
  });

  describe('error - text mode', () => {
    it('should output error message in text mode', () => {
      OutputFormatter.error('Operation failed');
      expect(consoleMocks.error).toHaveBeenCalledTimes(1);
      expect(consoleMocks.error).toHaveBeenCalledWith(
        expect.stringContaining('❌ Operation failed')
      );
    });

    it('should output error with Error object', () => {
      const error = new Error('Something went wrong');
      OutputFormatter.error('Operation failed', error);
      
      expect(consoleMocks.error).toHaveBeenCalledTimes(2);
      expect(consoleMocks.error).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining('❌ Operation failed')
      );
      expect(consoleMocks.error).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('Something went wrong')
      );
    });

    it('should include stack trace in debug mode', () => {
      const restore = mockEnv({ DEBUG: '1' });
      const error = new Error('Test error');
      
      OutputFormatter.error('Failed', error);
      
      expect(consoleMocks.error).toHaveBeenCalledTimes(3);
      expect(consoleMocks.error).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining('at ')
      );
      
      restore();
    });
  });

  describe('error - JSON mode', () => {
    beforeEach(() => {
      OutputFormatter.setFormat({ json: true });
    });

    it('should output error in JSON format', () => {
      OutputFormatter.error('Operation failed');
      
      const output = consoleMocks.error.mock.calls[0][0];
      const parsed = JSON.parse(output);
      
      expect(parsed.status).toBe('error');
      expect(parsed.message).toBe('Operation failed');
    });

    it('should include error details in JSON output', () => {
      const error = new Error('Something went wrong');
      OutputFormatter.error('Operation failed', error);
      
      const output = consoleMocks.error.mock.calls[0][0];
      const parsed = JSON.parse(output);
      
      expect(parsed.status).toBe('error');
      expect(parsed.message).toBe('Operation failed');
      expect(parsed.error).toBe('Something went wrong');
    });

    it('should include stack trace in JSON when DEBUG is set', () => {
      const restore = mockEnv({ DEBUG: '1' });
      const error = new Error('Test error');
      
      OutputFormatter.error('Failed', error);
      
      const output = consoleMocks.error.mock.calls[0][0];
      const parsed = JSON.parse(output);
      
      expect(parsed.stack).toBeDefined();
      expect(parsed.stack).toContain('at ');
      
      restore();
    });
  });

  describe('info', () => {
    it('should output info message in text mode', () => {
      OutputFormatter.info('Processing...');
      expect(consoleMocks.log).toHaveBeenCalledWith('Processing...');
    });

    it('should output info with data in text mode', () => {
      OutputFormatter.info('Processing...', { step: 1 });
      expect(consoleMocks.log).toHaveBeenCalledTimes(2);
    });

    it('should output info in JSON format', () => {
      OutputFormatter.setFormat({ json: true });
      OutputFormatter.info('Processing...');
      
      const output = consoleMocks.log.mock.calls[0][0];
      const parsed = JSON.parse(output);
      
      expect(parsed.status).toBe('info');
      expect(parsed.message).toBe('Processing...');
    });
  });

  describe('warning', () => {
    it('should output warning message in text mode', () => {
      OutputFormatter.warning('Caution advised');
      expect(consoleMocks.log).toHaveBeenCalledWith(
        expect.stringContaining('⚠️  Caution advised')
      );
    });

    it('should output warning in JSON format', () => {
      OutputFormatter.setFormat({ json: true });
      OutputFormatter.warning('Caution advised');
      
      const output = consoleMocks.log.mock.calls[0][0];
      const parsed = JSON.parse(output);
      
      expect(parsed.status).toBe('warning');
      expect(parsed.message).toBe('Caution advised');
    });
  });

  describe('data', () => {
    it('should output structured data in text mode', () => {
      const data = { name: 'test', value: 42 };
      OutputFormatter.data(data);
      
      expect(consoleMocks.log).toHaveBeenCalledTimes(1);
      const output = consoleMocks.log.mock.calls[0][0];
      expect(output).toContain('"name": "test"');
      expect(output).toContain('"value": 42');
    });

    it('should output data in JSON mode', () => {
      OutputFormatter.setFormat({ json: true });
      const data = { items: ['a', 'b', 'c'] };
      
      OutputFormatter.data(data);
      
      const output = consoleMocks.log.mock.calls[0][0];
      const parsed = JSON.parse(output);
      expect(parsed.items).toEqual(['a', 'b', 'c']);
    });

    it('should handle primitive data types', () => {
      OutputFormatter.data('simple string');
      expect(consoleMocks.log).toHaveBeenCalledWith('simple string');
    });
  });
});


