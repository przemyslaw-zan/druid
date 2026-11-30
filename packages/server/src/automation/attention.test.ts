import { EventEmitter } from 'node:events';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { flashBrowserWindow } from './attention';

function fakeSpawn(exitCode: number | 'error') {
  const calls: { command: string; args: readonly string[]; options: SpawnOptions }[] = [];
  const run = (command: string, args: readonly string[], options: SpawnOptions) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    setTimeout(() => {
      if (exitCode === 'error') child.emit('error', new Error('no PowerShell'));
      else child.emit('exit', exitCode);
    }, 0);
    return child as ChildProcess;
  };
  return { run, calls };
}

describe('flashBrowserWindow', () => {
  it.runIf(process.platform === 'win32')(
    'asks PowerShell, hidden, to flash the window of the browser with the account’s profile',
    async () => {
      const { run, calls } = fakeSpawn(0);

      const flashed = await flashBrowserWindow('C:\\Druid\\data\\profiles\\0b7c5a1e-2f4d', run);

      expect(flashed).toBe(true);
      const [call] = calls;
      expect(call?.command).toBe('powershell.exe');
      expect(call?.options).toMatchObject({ windowsHide: true, stdio: 'ignore' });
      // The profile's folder goes in the environment, never into the script itself.
      expect(call?.options.env?.DRUID_PROFILE_FOLDER).toBe('0b7c5a1e-2f4d');
      const script = Buffer.from(call?.args.at(-1) ?? '', 'base64').toString('utf16le');
      expect(script).toContain('FlashWindowEx');
      expect(script).toContain('$env:DRUID_PROFILE_FOLDER');
    },
  );

  it.runIf(process.platform === 'win32')(
    'says so when there was no window to flash, or no PowerShell',
    async () => {
      expect(await flashBrowserWindow('C:\\profiles\\x', fakeSpawn(1).run)).toBe(false);
      expect(await flashBrowserWindow('C:\\profiles\\x', fakeSpawn('error').run)).toBe(false);
    },
  );
});
