/**
 * `thonnas mcp-headers`: print the HTTP headers an MCP client should send to the marketplace MCP server, as one JSON object.
 *
 * AI tools that support a header-minting command (Claude Code's `headersHelper`) run it for each connection, so the signed-in
 * user's token reaches the marketplace without being written into any generated MCP config file. Signed out: `{}` (search
 * still works anonymously). Prints nothing else, and never fails.
 */

import { Command } from 'commander';
import { AuthTokenResolver } from '../../lib/auth-token-resolver';

// @intent The marketplace knows who is searching (upsell, context) when the user is logged in, with the token read from .thonnasrc at call time
export async function mcpHeaders(): Promise<Record<string, string>> {
  try {
    const token = await AuthTokenResolver.resolveToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

export function registerMcpHeadersCommand(parent: Command): void {
  parent
    .command('mcp-headers')
    .description('Print the auth headers for the marketplace MCP server as JSON (used by AI tools; no secrets are written to config files)')
    .action(async () => {
      process.stdout.write(`${JSON.stringify(await mcpHeaders())}\n`);
    });
}

