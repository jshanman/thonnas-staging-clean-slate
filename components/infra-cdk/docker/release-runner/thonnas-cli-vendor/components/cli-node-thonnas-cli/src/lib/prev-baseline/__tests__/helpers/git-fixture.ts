/**
 * Real-git test fixture: throwaway repositories under os.tmpdir().
 * Config is set repo-locally so a developer's global git settings (autocrlf, signing) cannot
 * change results.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

export class GitFixture {
  private readonly cleanups: string[] = [];

  private constructor(public readonly dir: string) {
    this.cleanups.push(dir);
  }

  /** @intent Create an initialised repo with deterministic local config */
  static create(prefix = 'baseline-fx-'): GitFixture {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    const fx = new GitFixture(dir);
    fx.git(['init', '-q']);
    fx.git(['config', 'user.name', 'Fixture']);
    fx.git(['config', 'user.email', 'fixture@example.invalid']);
    fx.git(['config', 'commit.gpgsign', 'false']);
    fx.git(['config', 'tag.gpgsign', 'false']);
    fx.git(['config', 'core.autocrlf', 'false']);
    return fx;
  }

  git(args: string[], cwd: string = this.dir): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
  }

  write(rel: string, content: string): void {
    const full = path.join(this.dir, rel);
    fs.ensureDirSync(path.dirname(full));
    fs.writeFileSync(full, content);
  }

  /** Write files (if any), stage everything, commit; returns the commit sha. */
  commit(message: string, files: Record<string, string> = {}): string {
    for (const [rel, content] of Object.entries(files)) this.write(rel, content);
    this.git(['add', '-A']);
    this.git(['commit', '-q', '--allow-empty', '-m', message]);
    return this.head();
  }

  /** Commit a thonnas-package.json at the given version (plus optional extra files). */
  release(version: string, name = '@thonnas/tm-fixture', files: Record<string, string> = {}): string {
    return this.commit(`chore: bump version to ${version}`, {
      'thonnas-package.json': JSON.stringify({ name, version }, null, 2) + '\n',
      ...files,
    });
  }

  head(): string {
    return this.git(['rev-parse', 'HEAD']);
  }

  tag(name: string, opts: { annotated?: boolean; ref?: string } = {}): void {
    const args = opts.annotated ? ['tag', '-a', name, '-m', name] : ['tag', name];
    if (opts.ref) args.push(opts.ref);
    this.git(args);
  }

  /** A shallow (depth 1) clone of this repo; cleaned up with the fixture. */
  cloneShallow(): string {
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-shallow-'));
    this.cleanups.push(dest);
    execFileSync('git', ['clone', '-q', '--depth', '1', '--no-local', 'file://' + this.dir.replace(/\\/g, '/'), dest], {
      encoding: 'utf8',
      windowsHide: true,
    });
    return dest;
  }

  /** A full clone with tags, autocrlf off (for equivalence checks). */
  cloneFull(): string {
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-clone-'));
    this.cleanups.push(dest);
    execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', this.dir, dest], {
      encoding: 'utf8',
      windowsHide: true,
    });
    return dest;
  }

  /** A plain directory that is not inside any git repository. */
  static plainDir(): { dir: string; cleanup: () => void } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-plain-'));
    return { dir, cleanup: () => fs.removeSync(dir) };
  }

  cleanup(): void {
    for (const d of this.cleanups) fs.removeSync(d);
  }
}

/** Map of relative POSIX path -> sha256 for every regular file under dir (excluding .git). */
export function hashTree(dir: string): Record<string, string> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const crypto = require('crypto') as typeof import('crypto');
  const out: Record<string, string> = {};
  const walk = (cur: string): void => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        out[path.relative(dir, full).replace(/\\/g, '/')] = crypto
          .createHash('sha256')
          .update(fs.readFileSync(full))
          .digest('hex');
      }
    }
  };
  walk(dir);
  return out;
}

