/**
 * Hardened tar extraction from a stream.
 * Used by prev-baseline to unpack `git archive` output. A separate file from PackageExtractor,
 * which extracts tarball *files* with package validation; this one takes a *stream*.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Readable } from 'stream';
import * as tar from 'tar';

/** @intent Reject entries that are links; baselines are read as plain files only */
function isLinkEntry(entry: unknown): boolean {
  const type = (entry as { type?: string }).type;
  return type === 'SymbolicLink' || type === 'Link';
}

/** @intent Fail if any extracted path resolves outside the destination directory */
async function assertContained(root: string, dir: string): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const resolved = path.resolve(full);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new Error(`Extracted path escapes the destination directory: ${full}`);
    }
    if (entry.isDirectory()) {
      await assertContained(root, full);
    }
  }
}

/**
 * @intent Extract a tar stream into cwd, refusing traversal, absolute paths and links
 * @param stream Tar data (e.g. stdout of `git archive`)
 * @param cwd Destination directory; created if missing
 * @throws on malformed archives, traversal/absolute entries, or containment violations
 */
export async function extractTarStream(stream: Readable, cwd: string): Promise<void> {
  await fs.ensureDir(cwd);
  const root = path.resolve(cwd);

  await new Promise<void>((resolve, reject) => {
    const extractor = tar.extract({
      cwd: root,
      strict: true,
      preservePaths: false,
      // @intent Links are dropped, not followed, so nothing can point outside the baseline
      filter: (_entryPath, entry) => !isLinkEntry(entry),
    });
    extractor.on('error', reject);
    extractor.on('close', () => resolve());
    stream.on('error', reject);
    stream.pipe(extractor as unknown as NodeJS.WritableStream);
  });

  await assertContained(root, root);
}

