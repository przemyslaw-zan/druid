import { spawn } from 'node:child_process';

/** Opens a URL in the user's default browser (Windows). */
export function openInDefaultBrowser(url: string): void {
  const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.on('error', (error) => {
    console.error(`Could not open the browser (${error.message}). Open ${url} yourself.`);
  });
  child.unref();
}
