/**
 * Open a URL in the user's default browser, with no shell in between.
 */

import { spawn } from 'child_process';

// @intent Pick the opener of the platform; the URL is one argument, never part of a shell line
export function browserCommand(url: string, platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  if (platform === 'win32') return { command: 'rundll32', args: ['url.dll,FileProtocolHandler', url] };
  if (platform === 'darwin') return { command: 'open', args: [url] };
  return { command: 'xdg-open', args: [url] };
}

// @intent Start the browser and report failure instead of throwing; the caller prints the URL either way
export function openBrowser(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const { command, args } = browserCommand(url);
      const child = spawn(command, args, { stdio: 'ignore', detached: true, shell: false });
      child.once('error', () => resolve(false));
      child.once('spawn', () => {
        child.unref();
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });
}

