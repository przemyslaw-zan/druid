// Builds dist/Druid/ (Druid.exe and its app folder) and dist/Druid-<version>-win-x64.zip.
// Druid.exe is a Node.js single executable application, so users need nothing installed:
//
//   Druid.exe        Node.js runtime with the launcher (packages/server/src/launcher.ts) embedded
//   app/server.cjs   the server and automation, bundled with esbuild
//   app/ui/          the built React UI
//   app/node_modules Playwright, kept as plain files
import { spawnSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';
import { inject } from 'postject';
import * as ResEdit from 'resedit';
import { createTranslator } from '../packages/shared/src/i18n/index';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const outDir = path.join(dist, 'Druid');
const appDir = path.join(outDir, 'app');
const workDir = path.join(dist, '.build');
/** Optional. When present, it becomes Druid.exe's icon. */
const iconFile = path.join(root, 'assets', 'druid.ico');

/** Installed next to the bundle rather than bundled: Playwright finds its own files at run time. */
const EXTERNAL_PACKAGES = ['playwright-core'];
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

/** A version as Druid is built under: 1.2.3, or 1.2.3-build.42 and the like. */
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

async function main(): Promise<void> {
  if (process.platform !== 'win32') throw new Error('Druid is packaged on Windows only.');
  const version = await buildVersion();

  step('Cleaning dist/');
  await rm(dist, { recursive: true, force: true });
  await mkdir(appDir, { recursive: true });
  await mkdir(workDir, { recursive: true });

  step('Building the UI');
  run('pnpm --filter @druid/ui build');
  await cp(path.join(root, 'packages', 'ui', 'dist'), path.join(appDir, 'ui'), { recursive: true });

  step('Bundling the server');
  await build({
    entryPoints: [path.join(root, 'packages', 'server', 'src', 'index.ts')],
    outfile: path.join(appDir, 'server.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    external: EXTERNAL_PACKAGES,
    sourcemap: true,
    define: { __DRUID_VERSION__: JSON.stringify(version) },
    logLevel: 'warning',
  });

  step('Installing Playwright into app/node_modules');
  const fromServer = createRequire(path.join(root, 'packages', 'server', 'package.json'));
  const dependencies: Record<string, string> = {};
  for (const name of EXTERNAL_PACKAGES) {
    dependencies[name] = await installedVersion(fromServer, name);
  }
  await writeJson(path.join(appDir, 'package.json'), {
    name: 'druid-app',
    version,
    private: true,
    dependencies,
  });
  run('npm install --omit=dev --no-audit --no-fund --no-package-lock --loglevel=error', appDir);

  step('Creating Druid.exe');
  await buildExecutable(path.join(outDir, 'Druid.exe'), version);
  await cp(path.join(root, 'LICENSE'), path.join(outDir, 'LICENSE.txt'));
  // For the people who unzip it, so in the app's language. Notepad wants CRLF.
  const { t } = createTranslator('pl');
  const readme = t('distribution.readme', { version }).replaceAll('\n', '\r\n');
  await writeFile(path.join(outDir, 'README.txt'), readme);

  step('Zipping');
  const zip = path.join(dist, `Druid-${version}-win-x64.zip`);
  // Windows' own tar (not Git's) can write zip files.
  const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  run(`"${tar}" -a -c -f "${zip}" -C "${dist}" Druid`);
  await rm(workDir, { recursive: true, force: true });

  console.log(`\nDone.`);
  console.log(`  ${path.relative(root, outDir)}\\  ${megabytes(await folderSize(outDir))}`);
  console.log(`  ${path.relative(root, zip)}  ${megabytes((await stat(zip)).size)}`);
}

/**
 * The four numbers Windows keeps an exe's version in, the build's number last:
 * 0.1.0-build.42 is 0.1.0.42, and 0.1.0 is 0.1.0.0.
 */
function windowsVersion(version: string): string {
  const dash = version.indexOf('-');
  if (dash === -1) return `${version}.0`;
  const build = Number(/(\d+)$/.exec(version.slice(dash + 1))?.[1] ?? 0);
  return `${version.slice(0, dash)}.${Math.min(build, 65_535)}`;
}

/**
 * The version to build: package.json's, or DRUID_VERSION where set. CI sets it so that each
 * build of master has its own (0.1.0-build.42): its release, its zip and the app itself
 * say which build it is.
 */
async function buildVersion(): Promise<string> {
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as {
    version: string;
  };
  const chosen = process.env.DRUID_VERSION?.trim() || version;
  if (!VERSION_PATTERN.test(chosen)) {
    throw new Error(`The version must look like 1.2.3 or 1.2.3-build.42, not "${chosen}".`);
  }
  return chosen;
}

async function buildExecutable(exe: string, version: string): Promise<void> {
  const launcher = path.join(workDir, 'launcher.cjs');
  const blob = path.join(workDir, 'sea-prep.blob');
  const config = path.join(workDir, 'sea-config.json');
  // A single file using only Node's own modules, as the embedded script must be.
  await build({
    entryPoints: [path.join(root, 'packages', 'server', 'src', 'launcher.ts')],
    outfile: launcher,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    logLevel: 'warning',
  });
  await writeJson(config, {
    main: launcher,
    output: blob,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
  });
  run(`"${process.execPath}" --experimental-sea-config "${config}"`);

  // Start from the Node.js binary running this script. Its signature is dropped because
  // it would no longer match once the app is injected; sign Druid.exe for wide distribution.
  const executable = ResEdit.NtExecutable.from(await readFile(process.execPath), {
    ignoreCert: true,
  });
  const resources = ResEdit.NtExecutableResource.from(executable);
  await brand(resources, version);
  resources.outputResource(executable);
  await writeFile(exe, Buffer.from(executable.generate()));

  await inject(exe, 'NODE_SEA_BLOB', await readFile(blob), { sentinelFuse: SEA_FUSE });
}

/** Names the exe "Druid" (Explorer, Task Manager) and sets its version and icon. */
async function brand(resources: ResEdit.NtExecutableResource, version: string): Promise<void> {
  for (const info of ResEdit.Resource.VersionInfo.fromEntries(resources.entries)) {
    info.setFileVersion(windowsVersion(version));
    info.setProductVersion(windowsVersion(version));
    for (const language of info.getAllLanguagesForStringValues()) {
      info.setStringValues(language, {
        FileDescription: 'Druid',
        ProductName: 'Druid',
        InternalName: 'Druid',
        OriginalFilename: 'Druid.exe',
        // Shown as it is in the file's details, with the build: 0.1.0-build.42.
        ProductVersion: version,
      });
      info.removeStringValue(language, 'CompanyName');
    }
    info.outputToResourceEntries(resources.entries);
  }

  const icon = await readFile(iconFile).catch(() => undefined);
  const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
  if (icon && group) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      resources.entries,
      group.id,
      group.lang,
      ResEdit.Data.IconFile.from(icon).icons.map((item) => item.data),
    );
  }
}

async function installedVersion(
  require: ReturnType<typeof createRequire>,
  name: string,
): Promise<string> {
  for (let dir = path.dirname(require.resolve(name)); ; dir = path.dirname(dir)) {
    try {
      const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8')) as {
        name?: string;
        version?: string;
      };
      if (pkg.name === name && pkg.version) return pkg.version;
    } catch {
      // No package.json here; keep looking upwards.
    }
    if (path.dirname(dir) === dir) throw new Error(`Cannot find the installed version of ${name}.`);
  }
}

function run(command: string, cwd = root): void {
  // Through a shell, because npm and pnpm are .cmd scripts on Windows.
  const result = spawnSync(command, { cwd, stdio: 'inherit', shell: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`"${command}" failed with exit code ${result.status}.`);
}

function step(message: string): void {
  console.log(`\n> ${message}`);
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function folderSize(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) total += (await stat(path.join(entry.parentPath, entry.name))).size;
  }
  return total;
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

await main();
