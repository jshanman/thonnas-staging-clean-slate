/**
 * Patch System Type Definitions
 * 
 * These types define the structure of patch manifests and patch files
 * used during component/module installation and upgrades.
 */

export interface PatchManifest {
  package: string;
  version: string;
  package_type: 'component' | 'module';
  patches: Patch[];
}

export interface Patch {
  id: string;
  type: 'initial' | 'incremental';
  from_version?: string;
  to_version?: string;
  description: string;
  intent_file: string;
  files: PatchFile[];
  external_files: PatchFile[];
}

export interface PatchFile {
  target_path: string;
  patch_file: string;
  operation: 'create' | 'modify' | 'delete';
  lock_file?: boolean;
  special?: 'lock-file' | 'module-wiring' | string;
  likely_customizations?: string[];
  ai_hints?: string[];
}

export interface PatchApplicationResult {
  success: boolean;
  file_path: string;
  patch_file: string;
  operation: 'create' | 'modify' | 'delete';
  applied: boolean;
  status: 'success' | 'conflict' | 'failed' | 'requires_ai' | 'ai_merge_failed';
  method?: 'git-apply' | 'git-apply-3way' | 'direct-create' | 'already-present' | 'additive-context' | 'manual' | 'ai-merge' | 'none';
  conflictMarkers?: boolean;
  error?: string;
  warnings?: string[];
  aiProvider?: string;
  aiConfidence?: number;
  aiValidated?: boolean;
  validationIssues?: string[];
  /** Post-merge verify attempts when ai_patch_merge_verify ran (host merge path). */
  patchMergeVerifyAttempts?: number;
  /** Whether verify command came from module or component manifest. */
  patchMergeVerifySource?: 'module' | 'component' | 'project';
  /** True when the last verify attempt timed out. */
  patchMergeVerifyTimedOut?: boolean;
}

/**
 * Result of git apply operation
 */
export interface GitApplyResult {
  success: boolean;
  method: 'git-apply' | 'git-apply-3way' | 'failed';
  hasConflicts: boolean;
  error?: string;
  stdout?: string;
  stderr?: string;
  errorType?: 'corrupt' | 'path' | 'format' | 'context' | 'unknown';
}

export interface InstallationContext {
  package_name: string;
  version: string;
  package_path: string; // .thonnas/packages/{name-version}/
  target_path: string;  // components/{component-name}/ or parent component path for modules
  manifest: PatchManifest;
}


