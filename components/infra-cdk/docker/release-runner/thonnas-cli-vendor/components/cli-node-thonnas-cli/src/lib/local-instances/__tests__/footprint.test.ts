import { Logger } from '../../logger';
import { checkFootprint, resetFootprintWarning } from '../footprint';

const MB = 1024 * 1024;

describe('checkFootprint', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    resetFootprintWarning();
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('warns when the declared memory exceeds what is free', () => {
    checkFootprint([{ componentKey: 'infra-docker', footprintMb: 4096 }], 1024 * MB);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('4096 MB');
    expect(String(warn.mock.calls[0][0])).toContain('1024 MB is free');
  });

  it('sums the declarations of all components', () => {
    checkFootprint(
      [
        { componentKey: 'a', footprintMb: 600 },
        { componentKey: 'b', footprintMb: 600 },
      ],
      1000 * MB,
    );
    expect(String(warn.mock.calls[0][0])).toContain('1200 MB');
  });

  it('stays silent when the memory fits', () => {
    checkFootprint([{ componentKey: 'a', footprintMb: 512 }], 2048 * MB);
    expect(warn).not.toHaveBeenCalled();
  });

  it('stays silent when nothing declares a footprint', () => {
    checkFootprint([{ componentKey: 'a' }, { componentKey: 'b', footprintMb: 0 }], 1 * MB);
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once per process', () => {
    checkFootprint([{ componentKey: 'a', footprintMb: 4096 }], 100 * MB);
    checkFootprint([{ componentKey: 'a', footprintMb: 4096 }], 100 * MB);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

