/**
 * @intent Build a single shell command line for infra providers (prefix from manifest + forwarded argv)
 */

// @intent Quote one argv token for cmd.exe or POSIX sh when spawning infra provider commands
export function shellQuoteInfraProviderArg(arg: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    if (!/[\s^&|()<>"]/.test(arg)) {
      return arg;
    }
    return `"${arg.replace(/"/g, '\\"')}"`;
  }
  if (/^[a-zA-Z0-9@_/:+.,=-]+$/.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * Join manifest command prefix with forwarded CLI args. Prefix often ends with ` -- ` (e.g. npm) so
 * extra args reach the underlying tool.
 */
// @intent Concatenate infra provider shell prefix and quoted forwarded args for spawn(..., { shell: true })
export function buildInfraProviderCommandLine(
  commandPrefix: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
): string {
  const prefix = commandPrefix.trimEnd();
  if (args.length === 0) {
    return prefix;
  }
  const tail = args.map((a) => shellQuoteInfraProviderArg(a, platform)).join(' ');
  return prefix.length > 0 ? `${prefix} ${tail}` : tail;
}

