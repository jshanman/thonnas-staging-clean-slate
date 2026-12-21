// @intent Normalize string vs object sourceType for setup and resolve

export type SourceTypeKind = 'generated' | 'user-provided' | 'imported' | 'script-or-user-provided';

export interface ScriptOrUserProvidedSourceType {
  type: 'script-or-user-provided';
  /** Path relative to the package directory. stdout must be a JSON object of name → value. */
  script: string;
  /** Passed to the script as THONNAS_GENERATOR_ARGS JSON. */
  args?: Record<string, unknown>;
}

export type SourceTypeSpec = SourceTypeKind | ScriptOrUserProvidedSourceType;

export function sourceTypeKind(sourceType: SourceTypeSpec | undefined): SourceTypeKind | undefined {
  if (!sourceType) return undefined;
  if (typeof sourceType === 'string') return sourceType;
  if (sourceType && typeof sourceType === 'object' && sourceType.type) {
    return sourceType.type;
  }
  return undefined;
}

export function isGeneratedSourceType(sourceType: SourceTypeSpec | undefined): boolean {
  return sourceTypeKind(sourceType) === 'generated';
}

export function needsSetupInput(sourceType: SourceTypeSpec | undefined): boolean {
  const kind = sourceTypeKind(sourceType);
  return kind === 'user-provided' || kind === 'script-or-user-provided';
}

export function scriptOrUserProvidedSpec(
  sourceType: SourceTypeSpec | undefined,
): ScriptOrUserProvidedSourceType | undefined {
  if (!sourceType || typeof sourceType === 'string') return undefined;
  if (sourceType.type !== 'script-or-user-provided') return undefined;
  if (!sourceType.script?.trim()) return undefined;
  return sourceType;
}

