import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildContextImageTag, computeBuildContextHash, resolveDockerBuildConfig } from './docker-build';

function makeComponentDir(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docker-build-test-'));
  for (const [relativePath, contents] of Object.entries(files)) {
    const full = path.join(dir, relativePath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  }
  return dir;
}

describe('resolveDockerBuildConfig', () => {
  it('returns undefined when no Dockerfile exists and no override is set', () => {
    const dir = makeComponentDir({ 'package.json': '{}' });
    expect(resolveDockerBuildConfig(dir)).toBeUndefined();
  });

  it('finds the conventional Dockerfile at the component root', () => {
    const dir = makeComponentDir({ Dockerfile: 'FROM scratch\n' });
    const config = resolveDockerBuildConfig(dir);
    expect(config?.dockerfilePath).toBe(path.join(dir, 'Dockerfile'));
    expect(config?.contextDir).toBe(dir);
    expect(config?.target).toBeUndefined();
  });

  it('honors an extras override for dockerfilePath/dockerContext/dockerTarget', () => {
    const dir = makeComponentDir({ 'docker/Dockerfile.custom': 'FROM scratch\n' });
    const config = resolveDockerBuildConfig(dir, {
      dockerfilePath: 'docker/Dockerfile.custom',
      dockerContext: 'docker',
      dockerTarget: 'production',
    });
    expect(config?.dockerfilePath).toBe(path.join(dir, 'docker', 'Dockerfile.custom'));
    expect(config?.contextDir).toBe(path.join(dir, 'docker'));
    expect(config?.target).toBe('production');
  });

  it('returns undefined when an override points at a missing Dockerfile', () => {
    const dir = makeComponentDir({ 'package.json': '{}' });
    expect(resolveDockerBuildConfig(dir, { dockerfilePath: 'missing/Dockerfile' })).toBeUndefined();
  });

  it('resolves docker.buildContext.<name> extras entries relative to projectRoot', () => {
    const projectRoot = makeComponentDir({ 'libs/contracts-lib/package.json': '{}' });
    const dir = makeComponentDir({ Dockerfile: 'FROM scratch\n' });
    const config = resolveDockerBuildConfig(
      dir,
      { 'docker.buildContext.contracts-lib': 'libs/contracts-lib' },
      projectRoot,
    );
    expect(config?.buildContexts).toEqual({
      'contracts-lib': path.join(projectRoot, 'libs', 'contracts-lib'),
    });
  });

  it('omits buildContexts when no docker.buildContext.* extras are present', () => {
    const dir = makeComponentDir({ Dockerfile: 'FROM scratch\n' });
    const config = resolveDockerBuildConfig(dir, { 'health.path': '/health' });
    expect(config?.buildContexts).toBeUndefined();
  });
});

describe('computeBuildContextHash / buildContextImageTag', () => {
  it('is deterministic for identical content', () => {
    const dir = makeComponentDir({ Dockerfile: 'FROM scratch\n', 'src/index.js': 'console.log(1)\n' });
    const config = resolveDockerBuildConfig(dir)!;
    expect(computeBuildContextHash(config)).toBe(computeBuildContextHash(config));
    expect(buildContextImageTag(config)).toMatch(/^src-[0-9a-f]{12}$/);
  });

  it('changes when a build-context file changes', () => {
    const dir = makeComponentDir({ Dockerfile: 'FROM scratch\n', 'src/index.js': 'console.log(1)\n' });
    const config = resolveDockerBuildConfig(dir)!;
    const before = computeBuildContextHash(config);
    fs.writeFileSync(path.join(dir, 'src', 'index.js'), 'console.log(2)\n');
    const after = computeBuildContextHash(config);
    expect(after).not.toBe(before);
  });

  it('ignores files matched by .dockerignore', () => {
    const dir = makeComponentDir({
      Dockerfile: 'FROM scratch\n',
      '.dockerignore': 'scratch.log\n',
      'scratch.log': 'irrelevant',
    });
    const config = resolveDockerBuildConfig(dir)!;
    const before = computeBuildContextHash(config);
    fs.writeFileSync(path.join(dir, 'scratch.log'), 'changed but ignored');
    const after = computeBuildContextHash(config);
    expect(after).toBe(before);
  });

  it('changes when a named build context file changes', () => {
    const projectRoot = makeComponentDir({ 'libs/contracts-lib/index.js': 'export const v = 1\n' });
    const dir = makeComponentDir({ Dockerfile: 'FROM scratch\n' });
    const config = resolveDockerBuildConfig(
      dir,
      { 'docker.buildContext.contracts-lib': 'libs/contracts-lib' },
      projectRoot,
    )!;
    const before = computeBuildContextHash(config);
    fs.writeFileSync(path.join(projectRoot, 'libs', 'contracts-lib', 'index.js'), 'export const v = 2\n');
    const after = computeBuildContextHash(config);
    expect(after).not.toBe(before);
  });

  it('ignores always-skipped directories like node_modules', () => {
    const dir = makeComponentDir({
      Dockerfile: 'FROM scratch\n',
      'node_modules/pkg/index.js': 'module.exports = {}\n',
    });
    const config = resolveDockerBuildConfig(dir)!;
    const before = computeBuildContextHash(config);
    fs.writeFileSync(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'changed');
    const after = computeBuildContextHash(config);
    expect(after).toBe(before);
  });
});

