import { ThonnasError } from '../../errors';
import { DEFAULT_PORT_RANGE, formatPortRange, parsePortRange } from '../port-range';

describe('parsePortRange', () => {
  it('defaults to 20000-29999', () => {
    expect(parsePortRange({})).toEqual(DEFAULT_PORT_RANGE);
    expect(formatPortRange(DEFAULT_PORT_RANGE)).toBe('20000-29999');
  });

  it('reads THONNAS_PORT_RANGE and tolerates whitespace', () => {
    expect(parsePortRange({ THONNAS_PORT_RANGE: ' 30000 - 30100 ' })).toEqual({ start: 30000, end: 30100 });
  });

  it.each(['abc', '20000', '30000-20000', '20000-20000', '80-9000', '20000-70000', '1-2-3', '-5-10'])(
    'rejects %s with the accepted format',
    (value) => {
      expect(() => parsePortRange({ THONNAS_PORT_RANGE: value })).toThrow(ThonnasError);
      expect(() => parsePortRange({ THONNAS_PORT_RANGE: value })).toThrow(/<start>-<end>/);
    },
  );

  it('treats an empty value as unset', () => {
    expect(parsePortRange({ THONNAS_PORT_RANGE: '  ' })).toEqual(DEFAULT_PORT_RANGE);
  });
});

