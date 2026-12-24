'use strict';

/**
 * Deterministic mock ai-provider runtime (CJS, no network).
 *
 * Default-exports an AiProviderRuntimeFactory. Used by the host runtime-loader
 * tests and as the CI/test provider (Phase 3, US-8). Output is a pure function of
 * the request so merge/prompt are fully reproducible.
 */

// @intent Map tm-* module names to common wiring symbols for deterministic removal
function tmModuleSymbols(moduleName) {
  const baseName = moduleName.replace(/^tm-/, '');
  const pascalCase = baseName
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return {
    moduleName,
    className: `Tm${pascalCase}Module`,
    altClassName: `${pascalCase}Module`,
  };
}

// @intent Detect whether a source line references a tm-* module wiring symbol
function lineReferencesModule(line, moduleName) {
  const { moduleName: mod, className, altClassName } = tmModuleSymbols(moduleName);
  if (line.includes(mod)) return true;
  if (line.includes(className)) return true;
  if (line.includes(altClassName)) return true;
  if (line.includes(`@thonnas/${mod}`)) return true;
  if (line.includes(`[${mod}]`)) return true;
  return false;
}

// @intent Strip listed tm-* modules from wiring file content while honoring keep list
function removeModulesFromFileContent(content, removeModules, keepModules) {
  const keep = new Set((keepModules || []).filter((name) => name.startsWith('tm-')));
  const remove = new Set(
    (removeModules || [])
      .filter((name) => name.startsWith('tm-') && !keep.has(name)),
  );
  if (remove.size === 0) return content;

  return content
    .split('\n')
    .filter((line) => {
      for (const mod of remove) {
        if (lineReferencesModule(line, mod)) return false;
      }
      return true;
    })
    .join('\n');
}

// @intent Parse module-removal / wiring-extraction prompts for tm-* targets
function parseModulesToRemoveFromPrompt(text) {
  const taskMatch = text.match(/YOUR TASK: Remove only these modules:\s*([^\n]+)/);
  if (taskMatch) {
    return taskMatch[1]
      .split(',')
      .map((part) => part.trim())
      .filter((name) => name.startsWith('tm-'));
  }

  const listMatch = text.match(/Remove only these modules:\s*\n((?:- tm-[^\n]+\n?)+)/);
  if (listMatch) {
    return [...listMatch[1].matchAll(/- (tm-[^\s]+)/g)].map((match) => match[1]);
  }

  const ruleMatch = text.match(/Remove only these modules:\s*(tm-[^\n]+)/);
  if (ruleMatch) {
    return ruleMatch[1]
      .split(',')
      .map((part) => part.trim())
      .filter((name) => name.startsWith('tm-'));
  }

  return null;
}

// @intent Parse keep-modules list from module-removal prompts
function parseKeepModulesFromPrompt(text) {
  const keepMatch = text.match(/Keep these modules[^\n]*:\s*\n((?:- [^\n]+\n?)+)/);
  if (!keepMatch) return [];
  return [...keepMatch[1].matchAll(/- (tm-[^\s]+)/g)].map((match) => match[1]);
}

// @intent Extract wiring file body from module-removal or wiring-extraction prompts
function parseInputFileFromPrompt(text) {
  const inputMatch = text.match(/INPUT FILE:\s*\n([\s\S]*?)\n\nOUTPUT/);
  if (inputMatch) return inputMatch[1];

  const codeBlockMatch = text.match(/Original file content:\s*\n+```[\w]*\s*\n([\s\S]*?)\n```/);
  if (codeBlockMatch) return codeBlockMatch[1];

  return null;
}

// @intent Answer module-removal prompts with cleaned file content when parseable
function tryModuleRemovalPrompt(promptText, systemText) {
  const combined = `${systemText || ''}\n${promptText || ''}`;
  const modulesToRemove =
    parseModulesToRemoveFromPrompt(promptText) || parseModulesToRemoveFromPrompt(systemText) || parseModulesToRemoveFromPrompt(combined);
  const inputFile = parseInputFileFromPrompt(promptText);
  if (!modulesToRemove || modulesToRemove.length === 0 || !inputFile) {
    return null;
  }
  const keepModules = parseKeepModulesFromPrompt(promptText);
  return removeModulesFromFileContent(inputFile, modulesToRemove, keepModules);
}

// @intent Build a deterministic runtime; all output derives from inputs only
function createMockRuntime(opts) {
  const options = opts || {};
  const defaultModel = options.model || 'mock-default';

  return {
    defaultModel,
    async isAvailable() {
      return true;
    },
    async merge(req) {
      const model = req && req.model ? req.model : defaultModel;
      const current = req && typeof req.currentFileContent === 'string' ? req.currentFileContent : '';
      const patch = req && typeof req.patchDiff === 'string' ? req.patchDiff : '';
      const addedLines = [];
      for (const line of patch.split('\n')) {
        if (line.startsWith('+') && !line.startsWith('+++')) {
          addedLines.push(line.slice(1));
        }
      }
      if (addedLines.length > 0 && current.length > 0) {
        const lines = current.split('\n');
        const anchorIdx = lines.findIndex((line) => line.startsWith('line2'));
        if (anchorIdx >= 0) {
          const merged = [...lines];
          merged.splice(anchorIdx + 1, 0, ...addedLines);
          return { ok: true, mergedContent: merged.join('\n') };
        }
      }
      const mergedContent = `${current}\n<<<MOCK-MERGE model=${model}>>>\n${patch}`;
      return { ok: true, mergedContent };
    },
    async prompt(req) {
      const model = req && req.model ? req.model : defaultModel;
      const text = req && typeof req.prompt === 'string' ? req.prompt : '';
      const system = req && typeof req.system === 'string' ? req.system : '';

      const cleaned = tryModuleRemovalPrompt(text, system);
      if (cleaned !== null) {
        return { text: cleaned };
      }

      return { text: `MOCK[${model}]: ${text}` };
    },
    async validateMerge(req) {
      const merged = req && typeof req.mergedContent === 'string' ? req.mergedContent : '';
      if (merged.includes('VALIDATION_FAIL_MARKER')) {
        return {
          ok: false,
          confidence: 0.2,
          error: 'Mock validation rejected merge',
          issues: ['VALIDATION_FAIL_MARKER present'],
        };
      }
      return { ok: true, confidence: 0.95 };
    },
  };
}

module.exports = createMockRuntime;
module.exports.default = createMockRuntime;

