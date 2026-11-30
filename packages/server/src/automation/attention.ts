// Draws the player's eye to an account's browser window when the game needs them there, as
// for its bot check: Windows flashes the window's taskbar button until they open it, as it
// does for any window asking for attention. PowerShell does it, so no native module is
// needed; anywhere but Windows, or if it fails, nothing happens.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import path from 'node:path';

/**
 * Finds the account's browser by its profile folder (the browser's own process, the one
 * without --type) and flashes its window's caption and taskbar button (3) until it comes
 * to the front (12). Exits with 1 when there is no such window.
 */
const FLASH_SCRIPT = String.raw`
$folder = $env:DRUID_PROFILE_FOLDER
$browser = Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe' OR Name = 'chrome.exe'" |
  Where-Object { $_.CommandLine -like "*$folder*" -and $_.CommandLine -notlike '*--type=*' } |
  Select-Object -First 1
if (-not $browser) { exit 1 }
$window = (Get-Process -Id $browser.ProcessId).MainWindowHandle
if ($window -eq [IntPtr]::Zero) { exit 1 }
Add-Type -Namespace Druid -Name Attention -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)]
public struct FlashInfo { public uint Size; public IntPtr Window; public uint Flags; public uint Count; public uint Timeout; }
[DllImport("user32.dll")]
public static extern bool FlashWindowEx(ref FlashInfo info);
'@
$info = New-Object Druid.Attention+FlashInfo
$info.Size = [System.Runtime.InteropServices.Marshal]::SizeOf($info)
$info.Window = $window
$info.Flags = 15
[Druid.Attention]::FlashWindowEx([ref]$info) | Out-Null
`;

type Spawn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

/**
 * Flashes the taskbar button of the browser window using this profile. Resolves whether a
 * window was found and flashed; it never fails.
 */
export function flashBrowserWindow(profileDir: string, run: Spawn = spawn): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    // Encoded, so the script's quotes and lines reach PowerShell as they are.
    const encoded = Buffer.from(FLASH_SCRIPT, 'utf16le').toString('base64');
    const child = run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        env: { ...process.env, DRUID_PROFILE_FOLDER: path.basename(profileDir) },
        stdio: 'ignore',
        windowsHide: true,
      },
    );
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}
