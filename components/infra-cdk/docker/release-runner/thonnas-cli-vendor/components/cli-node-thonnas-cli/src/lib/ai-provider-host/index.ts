/**
 * Host AI Provider — public barrel
 *
 * Single import surface for the CLI ↔ ai-provider lib contract, manifest types,
 * and the capability / use-case capability models.
 */

export * from './manifest-types';
export * from './contract';
export * from './capability-schema';
export * from './capability';
export * from './use-cases-schema';
export * from './default-use-cases';
export * from './ai-ready';
export * from './selectable-providers';
export * from './runtime-conformance';
export * from './runtime-loader';
export * from './thonnas-lib-resolve';
export * from './rules-context';
export * from './host-provider';
export * from './cli-provider-spec';
export * from './host-generate';
export * from './host-ai-provider';
export * from './host-merge';
export * from './init-inputs';
export * from './init-auth-methods';
export * from './init-hook-runner';
export * from './init-persist';
export * from './ai-credential-store';
export * from './ai-credential-status';
export * from './provider-secrets';
export * from './init-bootstrap';
export * from './init-prompt';
export * from './init-command';
export * from './init-prerequisites';
export * from './init-prerequisite-install';
export * from './doctor-ai-prerequisite';
export * from './operation-prefs';
export * from './ai-merge-failure-log';
export * from './ai-debug';
export * from './host-patch-validation';

