import * as fs from 'fs-extra';
import * as path from 'path';

type RuleCategory = 'TOP' | 'ARCHITECTURE' | 'COMPONENTS' | 'MODULES' | 'BOTTOM';

interface CursorRuleFile {
  name: string;
  priority: number;
  category: RuleCategory;
  content: string;
}

const CURSOR_OUTPUT_DIRS = [
  path.join('.cursor', 'commands'),
  path.join('.cursor', 'rules'),
  path.join('.cursor', 'agents'),
  path.join('.cursor', 'skills'),
];

async function collectMarkdownFiles(directory: string): Promise<string[]> {
  if (!(await fs.pathExists(directory))) return [];
  const files: string[] = [];

  const visit = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile() && /\.(md|mdc)$/i.test(entry.name)) {
        files.push(fullPath);
      }
    }
  };

  await visit(directory);
  return files;
}

function hasFrontmatter(content: string): boolean {
  return /^---\s*\n/.test(content);
}

function hasGlobs(content: string): boolean {
  return /^globs:/m.test(content);
}

function hasAlwaysApply(content: string): boolean {
  return /^alwaysApply:/m.test(content);
}

function insertFrontmatterField(content: string, line: string): string {
  if (!hasFrontmatter(content)) return content;
  const lines = content.split('\n');
  return [lines[0], line, ...lines.slice(1)].join('\n');
}

function extractGlobs(sourceContent: string): string | null {
  const multiline = sourceContent.match(/(?:globs|file_patterns):\s*\n((?:\s+-\s+[^\n]+\n?)+)/ms);
  if (multiline) {
    const globs = multiline[1]
      .split('\n')
      .map((line) => line.match(/^\s+-\s+"?([^"]+)"?/)?.[1]?.trim())
      .filter(Boolean) as string[];
    return globs.length > 0 ? globs.join(', ') : null;
  }

  const inline = sourceContent.match(/(?:globs|file_patterns):\s*(.+)$/m);
  if (!inline) return null;
  const value = inline[1].trim().replace(/^\[|\]$/g, '');
  return value.length > 0 ? value : null;
}

function extractPriority(content: string): number {
  const match = content.match(/^priority:\s*(\d+)/m);
  return match ? parseInt(match[1], 10) : 50;
}

function getCategoryFromPriority(priority: number): RuleCategory {
  if (priority < 25) return 'TOP';
  if (priority < 50) return 'ARCHITECTURE';
  if (priority < 75) return 'COMPONENTS';
  if (priority < 100) return 'MODULES';
  return 'BOTTOM';
}

function extractRuleBody(content: string): string {
  const match = content.match(/^---\s*\n[\s\S]*?\n---\s*\n([\s\S]*)$/);
  return match ? match[1].trim() : content.trim();
}

async function processGlobPatterns(projectRoot: string, sourceRulesDir: string): Promise<number> {
  const targetDir = path.join(projectRoot, '.cursor', 'rules');
  if (!(await fs.pathExists(sourceRulesDir)) || !(await fs.pathExists(targetDir))) return 0;

  let processed = 0;
  const sourceFiles = (await fs.readdir(sourceRulesDir)).filter((file) => file.endsWith('.md'));

  for (const sourceFile of sourceFiles) {
    const targetFile = path.join(targetDir, `${path.basename(sourceFile, '.md')}.mdc`);
    if (!(await fs.pathExists(targetFile))) continue;

    const sourceContent = await fs.readFile(path.join(sourceRulesDir, sourceFile), 'utf8');
    const globs = extractGlobs(sourceContent);
    if (!globs) continue;

    const targetContent = await fs.readFile(targetFile, 'utf8');
    if (hasGlobs(targetContent)) continue;

    await fs.writeFile(targetFile, insertFrontmatterField(targetContent, `globs: ${globs}`));
    processed++;
  }

  return processed;
}

async function addAlwaysApplyToFiles(projectRoot: string): Promise<number> {
  const targetDir = path.join(projectRoot, '.cursor', 'rules');
  if (!(await fs.pathExists(targetDir))) return 0;

  let count = 0;
  const files = (await fs.readdir(targetDir)).filter((file) => file.endsWith('.mdc'));
  for (const file of files) {
    const filePath = path.join(targetDir, file);
    const content = await fs.readFile(filePath, 'utf8');
    if (hasAlwaysApply(content) || hasGlobs(content) || !hasFrontmatter(content)) continue;

    await fs.writeFile(filePath, insertFrontmatterField(content, 'alwaysApply: true'));
    count++;
  }

  return count;
}

async function consolidateRules(projectRoot: string, sourceRulesDir: string): Promise<number> {
  const targetDir = path.join(projectRoot, '.cursor', 'rules');
  if (!(await fs.pathExists(targetDir))) return 0;

  const rules: CursorRuleFile[] = [];
  const files = (await fs.readdir(targetDir)).filter((file) => file.endsWith('.mdc'));

  for (const file of files) {
    const filePath = path.join(targetDir, file);
    const content = await fs.readFile(filePath, 'utf8');
    if (!hasAlwaysApply(content)) continue;

    const baseName = path.basename(file, '.mdc');
    const sourceFile = path.join(sourceRulesDir, `${baseName}.md`);
    const sourceContent = (await fs.pathExists(sourceFile))
      ? await fs.readFile(sourceFile, 'utf8')
      : content;
    const priority = extractPriority(sourceContent);

    rules.push({
      name: baseName,
      priority,
      category: getCategoryFromPriority(priority),
      content: extractRuleBody(content),
    });
  }

  rules.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  if (rules.length === 0) return 0;

  const categories: Record<RuleCategory, CursorRuleFile[]> = {
    TOP: [],
    ARCHITECTURE: [],
    COMPONENTS: [],
    MODULES: [],
    BOTTOM: [],
  };
  for (const rule of rules) {
    categories[rule.category].push(rule);
  }

  const categoryCounts = (Object.keys(categories) as RuleCategory[])
    .filter((category) => categories[category].length > 0)
    .map((category) => `${category} (${categories[category].length})`)
    .join(' -> ');

  const sections: string[] = [
    '<!-- Generated by thonnas ai sync. Do not edit directly. -->',
    '',
    '# Consolidated AI Agent Instructions',
    '',
    'Source: `.cursor/rules/*.mdc` files with `alwaysApply: true`.',
    '',
    'Priority convention: `0-24=top`, `25=architecture`, `50=components`, `75=modules`, `100+=bottom`.',
    '',
    `Order: ${categoryCounts}`,
    '',
    `Total rules: ${rules.length}`,
  ];

  for (const category of ['TOP', 'ARCHITECTURE', 'COMPONENTS', 'MODULES', 'BOTTOM'] as RuleCategory[]) {
    const categoryRules = categories[category];
    if (categoryRules.length === 0) continue;

    sections.push('', `## ${category}`);
    for (const rule of categoryRules) {
      sections.push(
        '',
        `### Rule: ${rule.name} (priority: ${rule.priority})`,
        '',
        rule.content,
      );
    }
  }

  await fs.writeFile(path.join(projectRoot, 'AGENTS.md'), `${sections.join('\n')}\n`);
  await ensureClaudeCompatibilityReference(projectRoot);
  return rules.length;
}

// @intent Tell whether CLAUDE.md is ours to manage: absent, or carrying the generated-by-thonnas marker
export async function isClaudeFileManaged(projectRoot: string): Promise<boolean> {
  const claudePath = path.join(projectRoot, 'CLAUDE.md');
  if (!(await fs.pathExists(claudePath))) return true;
  return (await fs.readFile(claudePath, 'utf8')).includes('Generated by thonnas ai sync');
}

// @intent Add the "type" Claude Code requires to URL-based servers in .mcp.json (it skips an entry that has a url but no type)
export async function ensureClaudeMcpServerTypes(projectRoot: string): Promise<boolean> {
  const mcpPath = path.join(projectRoot, '.mcp.json');
  if (!(await fs.pathExists(mcpPath))) return false;

  let config: { mcpServers?: Record<string, Record<string, unknown>> };
  try {
    config = await fs.readJson(mcpPath);
  } catch {
    return false;
  }

  let changed = false;
  for (const server of Object.values(config.mcpServers ?? {})) {
    if (server && typeof server.url === 'string' && !server.type && !server.command) {
      server.type = 'http';
      changed = true;
    }
  }
  if (changed) await fs.writeFile(mcpPath, `${JSON.stringify(config, null, 2)}\n`);
  return changed;
}

// @intent Keep CLAUDE.md a pointer to AGENTS.md; `replaceExisting` also overwrites content rulesync's claudecode target just wrote
export async function ensureClaudeCompatibilityReference(
  projectRoot: string,
  options: { replaceExisting?: boolean } = {},
): Promise<void> {
  if (!(await fs.pathExists(path.join(projectRoot, 'AGENTS.md')))) return;

  const claudePath = path.join(projectRoot, 'CLAUDE.md');
  const managed = [
    '<!-- Generated by thonnas ai sync. Do not edit directly. -->',
    '',
    '# Claude Code Instructions',
    '',
    'Read and follow `AGENTS.md` in this repository root before starting work.',
    '',
  ].join('\n');

  if (!(await fs.pathExists(claudePath))) {
    await fs.writeFile(claudePath, managed);
    return;
  }

  const existing = await fs.readFile(claudePath, 'utf8');
  if (options.replaceExisting || existing.includes('Generated by thonnas ai sync')) {
    await fs.writeFile(claudePath, managed);
  }
}

async function normalizeCursorOutput(projectRoot: string): Promise<string[]> {
  const processed: string[] = [];

  for (const relativeDir of CURSOR_OUTPUT_DIRS) {
    const dir = path.join(projectRoot, relativeDir);
    for (const filePath of await collectMarkdownFiles(dir)) {
      const original = await fs.readFile(filePath, 'utf8');
      const normalized = original
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line) => line.replace(/[ \t]+$/g, ''))
        .join('\n')
        .replace(/\n*$/g, '\n');

      if (normalized !== original) {
        await fs.writeFile(filePath, normalized);
      }
      processed.push(filePath);
    }
  }

  return processed.sort();
}

// @intent Deterministic in-CLI Cursor output handling, replacing legacy shell-script post-processing.
export async function postProcessCursorOutput(projectRoot: string, sourceRulesDir: string): Promise<{
  processedFiles: string[];
  globsProcessed: number;
  alwaysApplyAdded: number;
  rulesConsolidated: number;
}> {
  const globsProcessed = await processGlobPatterns(projectRoot, sourceRulesDir);
  const alwaysApplyAdded = await addAlwaysApplyToFiles(projectRoot);
  const rulesConsolidated = await consolidateRules(projectRoot, sourceRulesDir);
  const processedFiles = await normalizeCursorOutput(projectRoot);

  return {
    processedFiles,
    globsProcessed,
    alwaysApplyAdded,
    rulesConsolidated,
  };
}

