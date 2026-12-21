/**
 * CLI version: set at SEA build time via esbuild define (__THONNAS_CLI_VERSION__).
 * When not bundled (tsc only), this is undefined and UpdateNotifier falls back to thonnas-package.json / package.json.
 */
declare const __THONNAS_CLI_VERSION__: string | undefined;

export const CLI_VERSION: string | undefined =
  typeof __THONNAS_CLI_VERSION__ !== 'undefined' ? __THONNAS_CLI_VERSION__ : undefined;

