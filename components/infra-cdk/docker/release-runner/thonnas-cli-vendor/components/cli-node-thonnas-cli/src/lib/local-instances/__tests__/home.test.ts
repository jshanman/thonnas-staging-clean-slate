import * as os from 'os';
import * as path from 'path';
import { getThonnasHome } from '../home';

describe('getThonnasHome', () => {
  it('defaults to <homedir>/.thonnas', () => {
    expect(getThonnasHome({}, () => '/home/dev')).toBe(path.join('/home/dev', '.thonnas'));
  });

  it('uses the real home directory when none is injected', () => {
    expect(getThonnasHome({})).toBe(path.join(os.homedir(), '.thonnas'));
  });

  it('honors an absolute THONNAS_HOME override', () => {
    const abs = path.resolve(os.tmpdir(), 'thonnas-home-override');
    expect(getThonnasHome({ THONNAS_HOME: abs })).toBe(abs);
  });

  it('ignores a blank override', () => {
    expect(getThonnasHome({ THONNAS_HOME: '   ' }, () => '/home/dev')).toBe(path.join('/home/dev', '.thonnas'));
  });

  it('rejects a relative override so the cwd never decides where state lives', () => {
    expect(() => getThonnasHome({ THONNAS_HOME: './state' })).toThrow(/absolute path/);
  });
});

