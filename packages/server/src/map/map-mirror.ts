import path from 'node:path';
import { message, WorldIdSchema, type MapStatus, type Message } from '@druid/shared';
import { errorMessage } from '../errors';
import {
  downloadMapFile,
  MAP_FILES,
  mapFileModifiedAt,
  mapFileUrl,
  parseAllies,
  parsePlayers,
  parseVillages,
  type MapFile,
} from './map-files';
import { MapStore } from './map-store';

const CHECK_EVERY_MS = 10 * 60_000;
const FIRST_CHECK_AFTER_MS = 2_000;

export interface MapMirrorOptions {
  /** One SQLite file per world goes here. */
  dir: string;
  /** The worlds to mirror: those of the saved accounts. */
  worlds: () => Promise<string[]>;
  /** Where a world's files are. Tests point this at a fake site. */
  worldUrl?: (world: string) => string;
  fetch?: typeof fetch;
  now?: () => Date;
  checkEveryMs?: number;
  onError?: (world: string, error: unknown) => void;
}

interface WorldState {
  checkedAt?: Date;
  error?: Message;
}

export function plemionaWorldUrl(world: string): string {
  return `https://${world}.plemiona.pl`;
}

/**
 * Keeps a copy of each world's map. Every 10 minutes it asks for the files' dates (a HEAD
 * request, nothing downloaded) and downloads only files the world has republished, which
 * happens about once an hour. Each update adds history for villages that changed.
 */
export class MapMirror {
  readonly #stores = new Map<string, MapStore>();
  readonly #states = new Map<string, WorldState>();
  readonly #worldUrl: (world: string) => string;
  readonly #fetch: typeof fetch;
  readonly #now: () => Date;
  readonly #checkEveryMs: number;
  #timer: NodeJS.Timeout | undefined;
  #checking: Promise<void> = Promise.resolve();
  #nextCheckAt: Date | undefined;
  #stopped = false;

  constructor(private readonly options: MapMirrorOptions) {
    this.#worldUrl = options.worldUrl ?? plemionaWorldUrl;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? (() => new Date());
    this.#checkEveryMs = options.checkEveryMs ?? CHECK_EVERY_MS;
  }

  /** Checks shortly after starting, then every 10 minutes. */
  start(): void {
    this.#schedule(FIRST_CHECK_AFTER_MS);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#timer);
    await this.#checking;
    for (const store of this.#stores.values()) store.close();
    this.#stores.clear();
  }

  /** Checks every world once. Runs one check at a time. */
  checkAll(): Promise<void> {
    const checking = this.#checking.then(async () => {
      for (const world of await this.#worlds()) await this.check(world);
    });
    // A failed round must not stop the next one.
    this.#checking = checking.catch(() => undefined);
    return checking;
  }

  /** Brings one world's copy up to date. Problems are remembered for the UI, not thrown. */
  async check(world: string): Promise<void> {
    const state = this.#state(world);
    try {
      const store = this.store(world);
      for (const file of MAP_FILES) await this.#update(world, store, file);
      state.error = undefined;
    } catch (error) {
      state.error = message('errors.mapDownloadFailed', { world, detail: errorMessage(error) });
      this.options.onError?.(world, error);
    } finally {
      state.checkedAt = this.#now();
    }
  }

  async status(): Promise<MapStatus[]> {
    return (await this.#worlds()).map((world) => this.worldStatus(world));
  }

  /** Whether the world is one Druid mirrors. */
  async has(world: string): Promise<boolean> {
    return (await this.#worlds()).includes(world);
  }

  worldStatus(world: string): MapStatus {
    const summary = this.store(world).summary();
    const state = this.#state(world);
    return {
      world,
      villages: summary.villages,
      barbarianVillages: summary.barbarianVillages,
      players: summary.players,
      mapTime: summary.mapTime === undefined ? null : isoFromSeconds(summary.mapTime),
      lastChanges: summary.lastChanges ?? null,
      checkedAt: state.checkedAt?.toISOString() ?? null,
      nextCheckAt: this.#nextCheckAt?.toISOString() ?? null,
      ...(state.error && { error: state.error }),
    };
  }

  /** The world's copy, opened on first use. */
  store(world: string): MapStore {
    let store = this.#stores.get(world);
    if (!store) {
      store = new MapStore(path.join(this.options.dir, `${world}.sqlite`));
      this.#stores.set(world, store);
    }
    return store;
  }

  async #update(world: string, store: MapStore, file: MapFile): Promise<void> {
    const url = mapFileUrl(this.#worldUrl(world), file);
    const published = await mapFileModifiedAt(url, this.#fetch);
    const latest = store.lastModified(file);
    if (published !== undefined && latest !== undefined && published <= latest) return;

    const { text, modifiedAt } = await downloadMapFile(url, this.#fetch);
    const fetchedAt = Math.floor(this.#now().getTime() / 1000);
    const at = modifiedAt ?? published ?? fetchedAt;
    if (file === 'village') store.applyVillages(parseVillages(text), at, fetchedAt);
    else if (file === 'player') store.applyPlayers(parsePlayers(text), at, fetchedAt);
    else store.applyAllies(parseAllies(text), at, fetchedAt);
  }

  #schedule(delayMs: number): void {
    if (this.#stopped) return;
    this.#nextCheckAt = new Date(this.#now().getTime() + delayMs);
    this.#timer = setTimeout(() => {
      void this.checkAll()
        .catch((error: unknown) => this.options.onError?.('', error))
        .finally(() => this.#schedule(this.#checkEveryMs));
    }, delayMs);
    this.#timer.unref();
  }

  /** The accounts' worlds; an id that isn't a plain world id is never used as a file name. */
  async #worlds(): Promise<string[]> {
    const worlds = await this.options.worlds();
    return [...new Set(worlds)].filter((world) => WorldIdSchema.safeParse(world).success);
  }

  #state(world: string): WorldState {
    let state = this.#states.get(world);
    if (!state) {
      state = {};
      this.#states.set(world, state);
    }
    return state;
  }
}

function isoFromSeconds(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}
