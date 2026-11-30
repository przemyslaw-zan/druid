// The game's own icons, for the app to show: each unit's, and the sprite of the header
// bar's icons, the resources among them. The rally point Druid reads anyway shows where the
// game serves them (see parseGameIcons); each is downloaded once from the game's servers and
// kept with the app's data, so none is shipped with Druid.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isNodeError } from './fs-utils';

/** The image types the game serves its icons in, by file extension; webp first. */
const TYPES = { webp: 'image/webp', png: 'image/png' } as const;
type Extension = keyof typeof TYPES;

const NAME = /^[a-z_]{1,20}$/;
/** An 18 px icon is under 2 KB and the header sprite under 15 KB; this is far past both. */
const MAX_BYTES = 256 * 1024;
const DOWNLOAD_TIMEOUT_MS = 15_000;

export interface GameIcon {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
}

export class GameIcons {
  readonly #dir: string;
  readonly #fetch: typeof fetch;
  /** Downloads under way, by name, so a second page doesn't start another. */
  readonly #saving = new Map<string, Promise<void>>();

  constructor(dir: string, fetchImpl: typeof fetch = fetch) {
    this.#dir = dir;
    this.#fetch = fetchImpl;
  }

  /**
   * Saves each icon not saved yet, by name, from where the game serves it (see
   * parseGameIcons). Only the game's own image servers are asked. It never fails: without
   * an icon the app shows names.
   */
  async save(icons: Readonly<Record<string, string>>): Promise<void> {
    await Promise.all(Object.entries(icons).map(([name, url]) => this.#saveOne(name, url)));
  }

  /** A saved icon, or undefined. */
  async read(name: string): Promise<GameIcon | undefined> {
    if (!NAME.test(name)) return undefined;
    for (const extension of Object.keys(TYPES) as Extension[]) {
      try {
        const bytes = await readFile(this.#file(name, extension));
        return { bytes: new Uint8Array(bytes), type: TYPES[extension] };
      } catch (error) {
        if (!isNodeError(error, 'ENOENT')) throw error;
      }
    }
    return undefined;
  }

  async #saveOne(name: string, url: string): Promise<void> {
    const extension = gameImage(url);
    if (!NAME.test(name) || !extension) return;
    const running = this.#saving.get(name);
    if (running) return running;
    const job = (async () => {
      if (await this.read(name)) return;
      await this.#download(name, url, extension);
    })()
      .catch(() => undefined)
      .finally(() => this.#saving.delete(name));
    this.#saving.set(name, job);
    return job;
  }

  async #download(name: string, url: string, extension: Extension): Promise<void> {
    const response = await this.#fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) return;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return;
    await mkdir(this.#dir, { recursive: true });
    const file = this.#file(name, extension);
    const partial = `${file}.part`;
    await writeFile(partial, bytes);
    await rename(partial, file);
  }

  #file(name: string, extension: Extension): string {
    return path.join(this.#dir, `${name}.${extension}`);
  }
}

/** The file type of an image on the game's own servers (dspl.innogamescdn.com and the like). */
function gameImage(url: string): Extension | undefined {
  try {
    const { protocol, hostname, pathname } = new URL(url);
    if (protocol !== 'https:' || !hostname.endsWith('.innogamescdn.com')) return undefined;
    const extension = /\.(webp|png)$/.exec(pathname)?.[1];
    return extension === 'webp' || extension === 'png' ? extension : undefined;
  } catch {
    return undefined;
  }
}
