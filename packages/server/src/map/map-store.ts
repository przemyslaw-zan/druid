import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
  MapAlly,
  MapArea,
  MapPlayer,
  MapVillage,
  VillageDetails,
  WorldMap,
} from '@druid/shared';
import type { AllyRow, MapFile, PlayerRow, VillageRow } from './map-files';

const SCHEMA_VERSION = 1;

const SCHEMA = `
  -- Every file Druid has applied. Times are Unix seconds; modified_at is the file's
  -- Last-Modified, the moment the world published that state of the map.
  CREATE TABLE snapshots (
    file TEXT NOT NULL,
    modified_at INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL,
    rows INTEGER NOT NULL,
    changes INTEGER NOT NULL,
    PRIMARY KEY (file, modified_at)
  ) WITHOUT ROWID;

  -- The latest state of every village. player_id 0 is a barbarian village.
  CREATE TABLE villages (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    player_id INTEGER NOT NULL,
    points INTEGER NOT NULL,
    changed_at INTEGER NOT NULL
  );
  CREATE INDEX villages_by_position ON villages (x, y);
  CREATE INDEX villages_by_player ON villages (player_id);

  -- A row whenever a village first appears or changes owner or points.
  CREATE TABLE village_history (
    village_id INTEGER NOT NULL,
    at INTEGER NOT NULL,
    player_id INTEGER NOT NULL,
    points INTEGER NOT NULL,
    PRIMARY KEY (village_id, at)
  ) WITHOUT ROWID;

  -- Players and tribes are kept after they leave the world (seen_at stops moving),
  -- so the history can still name a village's former owners.
  CREATE TABLE players (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    ally_id INTEGER NOT NULL,
    villages INTEGER NOT NULL,
    points INTEGER NOT NULL,
    rank INTEGER NOT NULL,
    seen_at INTEGER NOT NULL
  );
  CREATE TABLE allies (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    tag TEXT NOT NULL,
    members INTEGER NOT NULL,
    villages INTEGER NOT NULL,
    points INTEGER NOT NULL,
    rank INTEGER NOT NULL,
    seen_at INTEGER NOT NULL
  );
`;

export interface MapSummary {
  villages: number;
  barbarianVillages: number;
  players: number;
  /** village.txt's Last-Modified of the latest applied update, in Unix seconds. */
  mapTime: number | undefined;
  lastChanges: number | undefined;
}

/** A world's map mirror: one SQLite file, e.g. data/worlds/pl236.sqlite. */
export class MapStore {
  readonly #db: DatabaseSync;

  constructor(readonly file: string) {
    mkdirSync(path.dirname(file), { recursive: true });
    this.#db = new DatabaseSync(file);
    this.#db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    const version = Number(this.#one('PRAGMA user_version')?.user_version ?? 0);
    if (version === 0) {
      this.#transaction(() => {
        this.#db.exec(SCHEMA);
        this.#db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      });
    } else if (version > SCHEMA_VERSION) {
      throw new Error(`${file} was written by a newer version of Druid.`);
    }
  }

  close(): void {
    this.#db.close();
  }

  /** The Last-Modified of the latest applied copy of a file, in Unix seconds. */
  lastModified(file: MapFile): number | undefined {
    const row = this.#one('SELECT max(modified_at) AS at FROM snapshots WHERE file = ?', file);
    return row?.at === null || row?.at === undefined ? undefined : Number(row.at);
  }

  /**
   * Applies a copy of village.txt published at `at`. Copies that are not newer than the
   * latest applied one are ignored, so applying twice is harmless.
   */
  applyVillages(villages: VillageRow[], at: number, fetchedAt: number): { changes: number } {
    if (!this.#isNewer('village', at)) return { changes: 0 };
    return this.#transaction(() => {
      const current = new Map<number, { playerId: number; points: number; name: string }>();
      for (const row of this.#all('SELECT id, player_id, points, name FROM villages')) {
        current.set(Number(row.id), {
          playerId: Number(row.player_id),
          points: Number(row.points),
          name: String(row.name),
        });
      }
      const upsert = this.#db.prepare(
        `INSERT INTO villages (id, name, x, y, player_id, points, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, x = excluded.x, y = excluded.y,
           player_id = excluded.player_id, points = excluded.points, changed_at = excluded.changed_at`,
      );
      const rename = this.#db.prepare('UPDATE villages SET name = ? WHERE id = ?');
      const remember = this.#db.prepare(
        'INSERT OR REPLACE INTO village_history (village_id, at, player_id, points) VALUES (?, ?, ?, ?)',
      );
      let changes = 0;
      for (const village of villages) {
        const before = current.get(village.id);
        if (!before || before.playerId !== village.playerId || before.points !== village.points) {
          upsert.run(
            village.id,
            village.name,
            village.x,
            village.y,
            village.playerId,
            village.points,
            at,
          );
          remember.run(village.id, at, village.playerId, village.points);
          changes++;
        } else if (before.name !== village.name) {
          rename.run(village.name, village.id);
        }
      }
      this.#snapshot('village', at, fetchedAt, villages.length, changes);
      return { changes };
    });
  }

  applyPlayers(players: PlayerRow[], at: number, fetchedAt: number): void {
    if (!this.#isNewer('player', at)) return;
    this.#transaction(() => {
      const upsert = this.#db.prepare(
        `INSERT OR REPLACE INTO players (id, name, ally_id, villages, points, rank, seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const p of players) upsert.run(p.id, p.name, p.allyId, p.villages, p.points, p.rank, at);
      this.#snapshot('player', at, fetchedAt, players.length, players.length);
    });
  }

  applyAllies(allies: AllyRow[], at: number, fetchedAt: number): void {
    if (!this.#isNewer('ally', at)) return;
    this.#transaction(() => {
      const upsert = this.#db.prepare(
        `INSERT OR REPLACE INTO allies (id, name, tag, members, villages, points, rank, seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const a of allies) {
        upsert.run(a.id, a.name, a.tag, a.members, a.villages, a.points, a.rank, at);
      }
      this.#snapshot('ally', at, fetchedAt, allies.length, allies.length);
    });
  }

  summary(): MapSummary {
    const counts = this.#one(
      `SELECT count(*) AS villages, coalesce(sum(player_id = 0), 0) AS barbarian FROM villages`,
    );
    const latest = this.#one(
      `SELECT modified_at, changes FROM snapshots WHERE file = 'village'
       ORDER BY modified_at DESC LIMIT 1`,
    );
    // Players listed in the latest player.txt; the others have left the world.
    const players = this.#one(
      `SELECT count(*) AS n FROM players
       WHERE seen_at = (SELECT max(modified_at) FROM snapshots WHERE file = 'player')`,
    );
    return {
      villages: Number(counts?.villages ?? 0),
      barbarianVillages: Number(counts?.barbarian ?? 0),
      players: Number(players?.n ?? 0),
      mapTime: latest ? Number(latest.modified_at) : undefined,
      lastChanges: latest ? Number(latest.changes) : undefined,
    };
  }

  /** The villages in a rectangle (inclusive), with their owners and tribes. */
  area(x0: number, y0: number, x1: number, y1: number): MapArea {
    const villages = this.#all(
      `SELECT id, name, x, y, player_id, points FROM villages
       WHERE x BETWEEN ? AND ? AND y BETWEEN ? AND ? ORDER BY y, x`,
      Math.min(x0, x1),
      Math.max(x0, x1),
      Math.min(y0, y1),
      Math.max(y0, y1),
    ).map(toVillage);
    const players = this.players(villages.map((village) => village.playerId));
    return { villages, players, allies: this.#allies(players.map((player) => player.allyId)) };
  }

  /** Every village, with the players who own them and their tribes. */
  worldMap(): WorldMap {
    const owners = 'SELECT DISTINCT player_id FROM villages WHERE player_id > 0';
    return {
      villages: this.#all('SELECT id, name, x, y, player_id, points FROM villages ORDER BY id').map(
        (row) => [
          Number(row.id),
          String(row.name),
          Number(row.x),
          Number(row.y),
          Number(row.player_id),
          Number(row.points),
        ],
      ),
      players: this.#all(`SELECT id, name, ally_id FROM players WHERE id IN (${owners})`).map(
        (row) => [Number(row.id), String(row.name), Number(row.ally_id)],
      ),
      allies: this.#all(
        `SELECT id, tag FROM allies WHERE id IN (SELECT ally_id FROM players WHERE id IN (${owners}))`,
      ).map((row) => [Number(row.id), String(row.tag)]),
    };
  }

  /** A village with its history of owners and points, oldest first. */
  village(id: number): VillageDetails | undefined {
    const row = this.#one(
      'SELECT id, name, x, y, player_id, points FROM villages WHERE id = ?',
      id,
    );
    if (!row) return undefined;
    const history = this.#all(
      'SELECT at, player_id, points FROM village_history WHERE village_id = ? ORDER BY at',
      id,
    ).map((change) => ({
      at: new Date(Number(change.at) * 1000).toISOString(),
      playerId: Number(change.player_id),
      points: Number(change.points),
    }));
    return {
      village: toVillage(row),
      history,
      players: this.players(history.map((change) => change.playerId)),
    };
  }

  /**
   * A village's points as the map stood at a moment (Unix milliseconds): from the newest
   * copy of the map published by then. Undefined when the map didn't have the village yet.
   */
  pointsAt(id: number, at: number): number | undefined {
    const row = this.#one(
      'SELECT points FROM village_history WHERE village_id = ? AND at <= ? ORDER BY at DESC LIMIT 1',
      id,
      Math.floor(at / 1000),
    );
    return row ? Number(row.points) : undefined;
  }

  /** A player by name, ignoring letter case. */
  playerNamed(name: string): MapPlayer | undefined {
    const row = this.#one(
      'SELECT id, name, ally_id, villages, points FROM players WHERE name = ? COLLATE NOCASE',
      name,
    );
    return row ? toPlayer(row) : undefined;
  }

  /** The villages that may be farmed: every barbarian one, and those of these players. */
  farmableVillages(playerIds: readonly number[]): MapVillage[] {
    const players = playerIds.filter((id) => id > 0);
    return this.#all(
      `SELECT id, name, x, y, player_id, points FROM villages
       WHERE player_id = 0 ${players.length > 0 ? `OR player_id IN (${players.map(() => '?').join(',')})` : ''}`,
      ...players,
    ).map(toVillage);
  }

  villagesOf(playerId: number): MapVillage[] {
    return this.#all(
      'SELECT id, name, x, y, player_id, points FROM villages WHERE player_id = ? ORDER BY id',
      playerId,
    ).map(toVillage);
  }

  players(ids: number[]): MapPlayer[] {
    const wanted = [...new Set(ids.filter((id) => id > 0))];
    if (wanted.length === 0) return [];
    return this.#all(
      `SELECT id, name, ally_id, villages, points FROM players
       WHERE id IN (${wanted.map(() => '?').join(',')})`,
      ...wanted,
    ).map(toPlayer);
  }

  #allies(ids: number[]): MapAlly[] {
    const wanted = [...new Set(ids.filter((id) => id > 0))];
    if (wanted.length === 0) return [];
    return this.#all(
      `SELECT id, name, tag FROM allies WHERE id IN (${wanted.map(() => '?').join(',')})`,
      ...wanted,
    ).map((row) => ({ id: Number(row.id), name: String(row.name), tag: String(row.tag) }));
  }

  #isNewer(file: MapFile, at: number): boolean {
    const latest = this.lastModified(file);
    return latest === undefined || at > latest;
  }

  #snapshot(file: MapFile, at: number, fetchedAt: number, rows: number, changes: number): void {
    this.#db
      .prepare(
        'INSERT INTO snapshots (file, modified_at, fetched_at, rows, changes) VALUES (?, ?, ?, ?, ?)',
      )
      .run(file, at, fetchedAt, rows, changes);
  }

  #transaction<T>(work: () => T): T {
    this.#db.exec('BEGIN');
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #one(sql: string, ...params: SQLInputValue[]): Record<string, unknown> | undefined {
    return this.#db.prepare(sql).get(...params);
  }

  #all(sql: string, ...params: SQLInputValue[]): Record<string, unknown>[] {
    return this.#db.prepare(sql).all(...params);
  }
}

function toVillage(row: Record<string, unknown>): MapVillage {
  return {
    id: Number(row.id),
    name: String(row.name),
    x: Number(row.x),
    y: Number(row.y),
    playerId: Number(row.player_id),
    points: Number(row.points),
  };
}

function toPlayer(row: Record<string, unknown>): MapPlayer {
  return {
    id: Number(row.id),
    name: String(row.name),
    allyId: Number(row.ally_id),
    villages: Number(row.villages),
    points: Number(row.points),
  };
}
