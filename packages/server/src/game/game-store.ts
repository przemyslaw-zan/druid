import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  accountKey,
  AttemptSchema,
  CommandSchema,
  FarmCycleSummarySchema,
  FarmModeSchema,
  MessageSchema,
  OwnVillageSchema,
  ReportSchema,
  UnitCountsSchema,
  UnitLimitsSchema,
  WorldConfigSchema,
  WorldIdSchema,
  type Attempt,
  type Command,
  type FarmCycleSummary,
  type FarmMode,
  type Message,
  type OwnVillage,
  type Report,
  type UnitCounts,
  type UnitLimits,
  type WorldConfig,
} from '@druid/shared';
import { z } from 'zod';

// Each record is kept whole as JSON (checked against its schema when read back), next to
// the columns it is looked up by. Times are Unix milliseconds. Each migration brings a file
// one version up; a new file goes through all of them.
const MIGRATIONS = [
  `
  CREATE TABLE world_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL,
    read_at INTEGER NOT NULL
  );

  -- One row per account read in this world, by its player.
  CREATE TABLE players (
    id INTEGER PRIMARY KEY,
    account TEXT NOT NULL,
    read_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX players_by_account ON players (account);

  -- The account's villages, with the units at home when last read.
  CREATE TABLE villages (
    id INTEGER PRIMARY KEY,
    player_id INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX villages_by_player ON villages (player_id);

  -- The villages' troop movements as last read. Each read replaces a village's list.
  CREATE TABLE commands (
    id INTEGER PRIMARY KEY,
    village_id INTEGER NOT NULL,
    arrives_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX commands_by_village ON commands (village_id, arrives_at);

  -- Every attack report read, by the village attacked.
  CREATE TABLE reports (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    from_village INTEGER NOT NULL,
    target_village INTEGER NOT NULL,
    data TEXT NOT NULL,
    read_at INTEGER NOT NULL
  );
  CREATE INDEX reports_by_target ON reports (target_village, at);
  `,
  `
  -- Players whose villages may be attacked, added by the user.
  CREATE TABLE whitelist (
    player_id INTEGER PRIMARY KEY,
    added_at INTEGER NOT NULL
  );
  `,
  `
  -- The farming loop of each account: its mode, why it stopped by itself, its last cycle.
  CREATE TABLE farm_loops (
    account TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    data TEXT NOT NULL
  );

  -- How many of each unit a village may have out farming, set by the user.
  CREATE TABLE unit_limits (
    village_id INTEGER PRIMARY KEY,
    data TEXT NOT NULL
  );

  -- Every attack of the farming loop: sent, tried in a dry run, skipped or failed. Kept for
  -- good, with what it brought back once its report is read, to check the estimates by.
  CREATE TABLE attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account TEXT NOT NULL,
    village_id INTEGER NOT NULL,
    target_village INTEGER NOT NULL,
    outcome TEXT NOT NULL,
    at INTEGER NOT NULL,
    arrives_at INTEGER,
    returns_at INTEGER,
    report_id INTEGER,
    data TEXT NOT NULL
  );
  CREATE INDEX attempts_by_account ON attempts (account, at);
  CREATE INDEX attempts_by_village ON attempts (village_id, returns_at);
  CREATE INDEX attempts_by_target ON attempts (target_village, arrives_at);
  `,
  `
  -- What the farming loop could use at the end of each sending cycle: the units it may farm
  -- with, at home or out on its attacks. How much of the time they farm is measured by them;
  -- a sample with nothing allotted marks when the loop stopped sending.
  CREATE TABLE farm_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account TEXT NOT NULL,
    at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX farm_samples_by_account ON farm_samples (account, at);

  -- For each account's own reports, day by day.
  CREATE INDEX reports_by_attacker ON reports (from_village, at);
  `,
  `
  -- Relic hunting: how many relics each account had found on a Polish day, as the treasury
  -- showed when Druid last looked.
  CREATE TABLE relics (
    account TEXT PRIMARY KEY,
    day TEXT NOT NULL,
    found INTEGER NOT NULL,
    read_at INTEGER NOT NULL
  );
  `,
  `
  -- Each village's population as Druid read it, a row whenever it changed: a battle has a
  -- chance at a relic when at least 5% of it fought.
  CREATE TABLE populations (
    village_id INTEGER NOT NULL,
    at INTEGER NOT NULL,
    population INTEGER NOT NULL,
    PRIMARY KEY (village_id, at)
  );

  -- The relics each account's player found, or made of three, as the treasury listed them.
  -- Kept for good: the treasury loses those used up making another.
  CREATE TABLE relic_finds (
    id INTEGER PRIMARY KEY,
    account TEXT NOT NULL,
    acquired_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX relic_finds_by_account ON relic_finds (account, acquired_at);
  `,
];

/**
 * What the farming loop could use at a moment (Unix milliseconds): every unit it may farm
 * with, at home or out on its attacks, and those out. Nothing allotted: it stopped sending
 * then (turned off, or Druid closed).
 */
export const FarmSampleSchema = z.object({
  at: z.number(),
  allotted: UnitCountsSchema,
  out: UnitCountsSchema,
});
export type FarmSample = z.infer<typeof FarmSampleSchema>;

/** The sample that marks when the farming loop stopped sending. */
export function stoppedSample(at: Date): FarmSample {
  return { at: at.getTime(), allotted: {}, out: {} };
}

/** A village's population as Druid read it at a moment (Unix milliseconds). */
export interface PopulationReading {
  at: number;
  population: number;
}

/** A relic the account's player found, or made of three, as the treasury listed it. */
export const RelicFoundSchema = z.object({
  id: z.int(),
  name: z.string(),
  /** To the second: for one found in a battle, the battle's time. */
  acquiredAt: z.iso.datetime(),
});
export type RelicFound = z.infer<typeof RelicFoundSchema>;

/**
 * The farming loop of an account as kept between runs of Druid. Its mode is turned off when
 * Druid starts (see FarmLoop.start), the rest stays. An older "paused" flag is dropped.
 */
export interface FarmLoopState {
  mode: FarmMode;
  error: Message | null;
  lastCycle: FarmCycleSummary | null;
}

const FarmLoopDataSchema = z.object({
  error: MessageSchema.nullable(),
  lastCycle: FarmCycleSummarySchema.nullable(),
});

/** How far apart a report's battle and the attack's arrival may be to be the same attack. */
const SAME_ATTACK_MS = 5_000;

/**
 * What Druid read in one world's game on the user's accounts: one SQLite file, e.g.
 * data/game/pl236.sqlite. Unlike the map, which is public, this is the accounts' own data.
 */
export class GameStore {
  readonly #db: DatabaseSync;

  constructor(readonly file: string) {
    mkdirSync(path.dirname(file), { recursive: true });
    this.#db = new DatabaseSync(file);
    this.#db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    const version = Number(this.#one('PRAGMA user_version')?.user_version ?? 0);
    if (version > MIGRATIONS.length) {
      this.#db.close();
      throw new Error(`${file} was written by a newer version of Druid.`);
    }
    if (version === MIGRATIONS.length) return;
    this.#transaction(() => {
      for (const migration of MIGRATIONS.slice(version)) this.#db.exec(migration);
      this.#db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
    });
  }

  close(): void {
    this.#db.close();
  }

  /** The world's settings; undefined until read, or when read by an older Druid that kept less. */
  worldConfig(): WorldConfig | undefined {
    const row = this.#one('SELECT data FROM world_config WHERE id = 1');
    if (!row) return undefined;
    const parsed = WorldConfigSchema.safeParse(JSON.parse(String(row.data)));
    return parsed.success ? parsed.data : undefined;
  }

  saveWorldConfig(config: WorldConfig, readAt: Date): void {
    this.#db
      .prepare('INSERT OR REPLACE INTO world_config (id, data, read_at) VALUES (1, ?, ?)')
      .run(JSON.stringify(config), readAt.getTime());
  }

  /** The reports among `ids` that have been read already. */
  knownReports(ids: readonly number[]): Set<number> {
    if (ids.length === 0) return new Set();
    const rows = this.#all(
      `SELECT id FROM reports WHERE id IN (${ids.map(() => '?').join(',')})`,
      ...ids,
    );
    return new Set(rows.map((row) => Number(row.id)));
  }

  saveReport(report: Report, readAt: Date): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO reports (id, at, from_village, target_village, data, read_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        report.id,
        Date.parse(report.at),
        report.from.id,
        report.target.id,
        JSON.stringify(report),
        readAt.getTime(),
      );
  }

  /**
   * Every report read, oldest first by its battle. One another player forwarded, on their own
   * attack, is news about the village like any (its buildings, what it held then); the
   * account's statistics and Druid's attempts only take its own (see reportsFrom and
   * linkReports).
   */
  allReports(): Report[] {
    return this.#all('SELECT data FROM reports ORDER BY at, id').map((row) =>
      parseData(ReportSchema, row.data),
    );
  }

  /**
   * The reports on attacks from these villages whose battles were at `since` or later (and
   * before `until`), oldest first.
   */
  reportsFrom(
    villageIds: readonly number[],
    since: number,
    until = Number.MAX_SAFE_INTEGER,
  ): Report[] {
    if (villageIds.length === 0) return [];
    return this.#all(
      `SELECT data FROM reports WHERE from_village IN (${villageIds.map(() => '?').join(',')})
       AND at >= ? AND at < ? ORDER BY at, id`,
      ...villageIds,
      since,
      until,
    ).map((row) => parseData(ReportSchema, row.data));
  }

  /** Players whose villages may be attacked, in the order they were added. */
  whitelist(): number[] {
    return this.#all('SELECT player_id FROM whitelist ORDER BY added_at, player_id').map((row) =>
      Number(row.player_id),
    );
  }

  addToWhitelist(playerId: number, at: Date): void {
    this.#db
      .prepare('INSERT OR IGNORE INTO whitelist (player_id, added_at) VALUES (?, ?)')
      .run(playerId, at.getTime());
  }

  removeFromWhitelist(playerId: number): void {
    this.#db.prepare('DELETE FROM whitelist WHERE player_id = ?').run(playerId);
  }

  /** The reports on a village, newest first. */
  reportsOn(villageId: number, limit = 50): Report[] {
    return this.#all(
      'SELECT data FROM reports WHERE target_village = ? ORDER BY at DESC LIMIT ?',
      villageId,
      limit,
    ).map((row) => parseData(ReportSchema, row.data));
  }

  /** Records that the account plays as this player, and when its game was last read. */
  saveRead(username: string, playerId: number, readAt: Date): void {
    this.#transaction(() => {
      this.#db
        .prepare('DELETE FROM players WHERE account = ? AND id <> ?')
        .run(accountKey(username), playerId);
      this.#db
        .prepare('INSERT OR REPLACE INTO players (id, account, read_at) VALUES (?, ?, ?)')
        .run(playerId, accountKey(username), readAt.getTime());
    });
  }

  /** The account's player and when its game was last read, if it has been. */
  lastRead(username: string): { playerId: number; readAt: Date } | undefined {
    const row = this.#one(
      'SELECT id, read_at FROM players WHERE account = ?',
      accountKey(username),
    );
    return row ? { playerId: Number(row.id), readAt: new Date(Number(row.read_at)) } : undefined;
  }

  /** The relics the account found on a Polish day; undefined unless the treasury was read then. */
  relicsFound(username: string, day: string): number | undefined {
    const row = this.#one(
      'SELECT found FROM relics WHERE account = ? AND day = ?',
      accountKey(username),
      day,
    );
    return row ? Number(row.found) : undefined;
  }

  saveRelicsFound(username: string, day: string, found: number, readAt: Date): void {
    this.#db
      .prepare('INSERT OR REPLACE INTO relics (account, day, found, read_at) VALUES (?, ?, ?, ?)')
      .run(accountKey(username), day, found, readAt.getTime());
  }

  /**
   * Keeps the relics the treasury lists as the player's: each as it was first seen, which
   * for one found in a battle is with the battle's time.
   */
  saveRelicFinds(username: string, relics: readonly RelicFound[]): void {
    const insert = this.#db.prepare(
      'INSERT OR IGNORE INTO relic_finds (id, account, acquired_at, data) VALUES (?, ?, ?, ?)',
    );
    this.#transaction(() => {
      for (const relic of relics) {
        insert.run(
          relic.id,
          accountKey(username),
          Date.parse(relic.acquiredAt),
          JSON.stringify(relic),
        );
      }
    });
  }

  /** The account's relics got at `since` or later, oldest first. */
  relicFinds(username: string, since = 0): RelicFound[] {
    return this.#all(
      'SELECT data FROM relic_finds WHERE account = ? AND acquired_at >= ? ORDER BY acquired_at, id',
      accountKey(username),
      since,
    ).map((row) => parseData(RelicFoundSchema, row.data));
  }

  /** Saves the village as just read, and its population when that changed. */
  saveVillage(playerId: number, village: OwnVillage): void {
    const id = village.village.id;
    const at = Date.parse(village.readAt);
    this.#transaction(() => {
      this.#db
        .prepare('INSERT OR REPLACE INTO villages (id, player_id, data) VALUES (?, ?, ?)')
        .run(id, playerId, JSON.stringify(village));
      if (village.population === null) return;
      const last = this.#one(
        'SELECT at, population FROM populations WHERE village_id = ? ORDER BY at DESC LIMIT 1',
        id,
      );
      // Saved again after sending (the units sent no longer at home), it was read no later.
      if (last && (Number(last.population) === village.population || Number(last.at) >= at)) {
        return;
      }
      this.#db
        .prepare('INSERT INTO populations (village_id, at, population) VALUES (?, ?, ?)')
        .run(id, at, village.population);
    });
  }

  /**
   * Each village's population as read from the last reading before `since` on, oldest
   * first: what it was at a moment is the latest reading at or before it.
   */
  populations(villageIds: readonly number[], since: number): Map<number, PopulationReading[]> {
    const readings = new Map<number, PopulationReading[]>();
    if (villageIds.length === 0) return readings;
    const rows = this.#all(
      `SELECT village_id, at, population FROM populations
       WHERE village_id IN (${villageIds.map(() => '?').join(',')})
       AND at >= COALESCE(
         (SELECT MAX(earlier.at) FROM populations earlier
          WHERE earlier.village_id = populations.village_id AND earlier.at <= ?),
         ?)
       ORDER BY village_id, at`,
      ...villageIds,
      since,
      since,
    );
    for (const row of rows) {
      const villageId = Number(row.village_id);
      const list = readings.get(villageId) ?? [];
      list.push({ at: Number(row.at), population: Number(row.population) });
      readings.set(villageId, list);
    }
    return readings;
  }

  villagesOf(playerId: number): OwnVillage[] {
    return this.#all('SELECT data FROM villages WHERE player_id = ? ORDER BY id', playerId).map(
      (row) => parseData(OwnVillageSchema, row.data),
    );
  }

  /** A troop movement read before, to be reused while it hasn't changed. */
  command(id: number): Command | undefined {
    const row = this.#one('SELECT data FROM commands WHERE id = ?', id);
    return row ? parseData(CommandSchema, row.data) : undefined;
  }

  /** Replaces a village's troop movements with those just read. */
  saveCommands(villageId: number, commands: readonly Command[]): void {
    this.#transaction(() => {
      this.#db.prepare('DELETE FROM commands WHERE village_id = ?').run(villageId);
      const insert = this.#db.prepare(
        'INSERT OR REPLACE INTO commands (id, village_id, arrives_at, data) VALUES (?, ?, ?, ?)',
      );
      for (const command of commands) {
        insert.run(command.id, villageId, Date.parse(command.arrivesAt), JSON.stringify(command));
      }
    });
  }

  /** The troop movements of every village of the accounts, soonest first. */
  allCommands(): Command[] {
    return this.#all('SELECT data FROM commands ORDER BY arrives_at, id').map((row) =>
      parseData(CommandSchema, row.data),
    );
  }

  /** The troop movements of these villages, soonest first. */
  commandsOf(villageIds: readonly number[]): Command[] {
    if (villageIds.length === 0) return [];
    return this.#all(
      `SELECT data FROM commands WHERE village_id IN (${villageIds.map(() => '?').join(',')})
       ORDER BY arrives_at, id`,
      ...villageIds,
    ).map((row) => parseData(CommandSchema, row.data));
  }

  /** Adds or replaces one troop movement, such as an attack Druid has just sent. */
  saveCommand(command: Command): void {
    this.#db
      .prepare(
        'INSERT OR REPLACE INTO commands (id, village_id, arrives_at, data) VALUES (?, ?, ?, ?)',
      )
      .run(command.id, command.villageId, Date.parse(command.arrivesAt), JSON.stringify(command));
  }

  /** One of the accounts' villages, if Druid has read it. */
  ownVillage(villageId: number): OwnVillage | undefined {
    const row = this.#one('SELECT data FROM villages WHERE id = ?', villageId);
    return row ? parseData(OwnVillageSchema, row.data) : undefined;
  }

  /** The account's farming loop; off until the user turns it on. */
  farmLoop(username: string): FarmLoopState {
    const row = this.#one(
      'SELECT mode, data FROM farm_loops WHERE account = ?',
      accountKey(username),
    );
    if (!row) return { mode: 'off', error: null, lastCycle: null };
    const mode = FarmModeSchema.safeParse(row.mode);
    const data = FarmLoopDataSchema.safeParse(JSON.parse(String(row.data)));
    return {
      mode: mode.success ? mode.data : 'off',
      error: data.success ? data.data.error : null,
      lastCycle: data.success ? data.data.lastCycle : null,
    };
  }

  saveFarmLoop(username: string, state: FarmLoopState): void {
    const { error, lastCycle } = state;
    this.#db
      .prepare('INSERT OR REPLACE INTO farm_loops (account, mode, data) VALUES (?, ?, ?)')
      .run(accountKey(username), state.mode, JSON.stringify({ error, lastCycle }));
  }

  /** The village's farming limits; empty when every unit may farm. */
  unitLimits(villageId: number): UnitLimits {
    const row = this.#one('SELECT data FROM unit_limits WHERE village_id = ?', villageId);
    return row ? parseData(UnitLimitsSchema, row.data) : {};
  }

  setUnitLimits(villageId: number, limits: UnitLimits): void {
    if (Object.keys(limits).length === 0) {
      this.#db.prepare('DELETE FROM unit_limits WHERE village_id = ?').run(villageId);
      return;
    }
    this.#db
      .prepare('INSERT OR REPLACE INTO unit_limits (village_id, data) VALUES (?, ?)')
      .run(villageId, JSON.stringify(limits));
  }

  /** Records an attack of the farming loop, and gives it its id. */
  saveAttempt(attempt: Omit<Attempt, 'id'>): Attempt {
    const time = (iso: string | null) => (iso === null ? null : Date.parse(iso));
    const { lastInsertRowid } = this.#db
      .prepare(
        `INSERT INTO attempts
           (account, village_id, target_village, outcome, at, arrives_at, returns_at, data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        accountKey(attempt.username),
        attempt.villageId,
        attempt.attack.village.id,
        attempt.outcome,
        Date.parse(attempt.at),
        time(attempt.arrivesAt),
        time(attempt.returnsAt),
        JSON.stringify(attempt),
      );
    return { ...attempt, id: Number(lastInsertRowid) };
  }

  /** The account's latest attempts, newest first. */
  attempts(username: string, limit = 30): Attempt[] {
    return this.#all(
      'SELECT id, data FROM attempts WHERE account = ? ORDER BY at DESC, id DESC LIMIT ?',
      accountKey(username),
      limit,
    ).map(attemptOf);
  }

  /** Every attempt of every account, oldest first, for looking back at the estimates. */
  allAttempts(): Attempt[] {
    return this.#all('SELECT id, data FROM attempts ORDER BY at, id').map(attemptOf);
  }

  /** The account's attempts made at `since` or later, oldest first. */
  attemptsSince(username: string, since: number): Attempt[] {
    return this.#all(
      'SELECT id, data FROM attempts WHERE account = ? AND at >= ? ORDER BY at, id',
      accountKey(username),
      since,
    ).map(attemptOf);
  }

  /** The units of the village still out on attacks Druid sent: what its limits count. */
  farmingOut(villageId: number, now: Date): UnitCounts {
    const out: UnitCounts = {};
    const rows = this.#all(
      `SELECT id, data FROM attempts
       WHERE village_id = ? AND outcome = 'sent' AND returns_at > ?`,
      villageId,
      now.getTime(),
    );
    for (const attempt of rows.map(attemptOf)) {
      for (const [unit, count] of Object.entries(attempt.attack.units)) {
        out[unit] = (out[unit] ?? 0) + count;
      }
    }
    return out;
  }

  /**
   * Records what the farming loop could use at the end of a sending cycle, or, with nothing
   * allotted, that it stopped sending.
   */
  saveFarmSample(username: string, sample: FarmSample): void {
    this.#db
      .prepare('INSERT INTO farm_samples (account, at, data) VALUES (?, ?, ?)')
      .run(accountKey(username), sample.at, JSON.stringify(sample));
  }

  /** The account's samples taken at `since` or later, oldest first. */
  farmSamples(username: string, since = 0): FarmSample[] {
    return this.#all(
      'SELECT data FROM farm_samples WHERE account = ? AND at >= ? ORDER BY at, id',
      accountKey(username),
      since,
    ).map((row) => parseData(FarmSampleSchema, row.data));
  }

  /**
   * The villages an attempt of the account was skipped or failed on since `since`, for a
   * reason to do with the village (not, say, units missing at home).
   */
  refusedTargets(username: string, since: Date): Set<number> {
    const rows = this.#all(
      `SELECT id, data FROM attempts
       WHERE account = ? AND outcome IN ('skipped', 'failed') AND at >= ?`,
      accountKey(username),
      since.getTime(),
    );
    return new Set(
      rows
        .map(attemptOf)
        // Units gone missing say nothing about the village; an attack too weak for the
        // morale shown is planned stronger next time, with that morale.
        .filter(
          (attempt) =>
            attempt.reason?.key !== 'farm.reason.unitsMissing' &&
            attempt.reason?.key !== 'farm.reason.tooWeak',
        )
        .map((attempt) => attempt.attack.village.id),
    );
  }

  /** The morale the game last showed against each player (0–1), since then. */
  moraleShown(username: string, since: Date): Map<number, number> {
    const rows = this.#all(
      'SELECT id, data FROM attempts WHERE account = ? AND at >= ? ORDER BY at DESC, id DESC',
      accountKey(username),
      since.getTime(),
    );
    const morale = new Map<number, number>();
    for (const { confirmation } of rows.map(attemptOf)) {
      if (confirmation && confirmation.playerId > 0 && !morale.has(confirmation.playerId)) {
        morale.set(confirmation.playerId, confirmation.morale / 100);
      }
    }
    return morale;
  }

  /**
   * Gives each sent attack its report once that is read: the report on its target from
   * its village whose battle was when the attack arrived. Returns how many were matched.
   */
  linkReports(): number {
    const rows = this.#all(
      `SELECT a.id AS id, a.data AS data, r.data AS report
       FROM attempts a
       JOIN reports r ON r.target_village = a.target_village AND r.from_village = a.village_id
         AND ABS(r.at - a.arrives_at) <= ?
       WHERE a.outcome = 'sent' AND a.report_id IS NULL
       ORDER BY a.id, ABS(r.at - a.arrives_at)`,
      SAME_ATTACK_MS,
    );
    const linked = new Set<number>();
    const used = new Set<number>();
    const update = this.#db.prepare('UPDATE attempts SET report_id = ?, data = ? WHERE id = ?');
    this.#transaction(() => {
      for (const row of rows) {
        const id = Number(row.id);
        const report = parseData(ReportSchema, row.report);
        if (linked.has(id) || used.has(report.id)) continue;
        const attempt = attemptOf(row);
        const withReport: Attempt = {
          ...attempt,
          report: {
            id: report.id,
            at: report.at,
            carried: report.loot?.carried ?? 0,
            capacity: report.loot?.capacity ?? 0,
            lost: report.lost,
          },
        };
        update.run(report.id, JSON.stringify(withReport), id);
        linked.add(id);
        used.add(report.id);
      }
    });
    return linked.size;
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

function parseData<T>(schema: z.ZodType<T>, data: unknown): T {
  return schema.parse(JSON.parse(String(data)));
}

/** An attempt as saved: its data, with the id of its row. */
function attemptOf(row: Record<string, unknown>): Attempt {
  return AttemptSchema.parse({ ...(JSON.parse(String(row.data)) as object), id: Number(row.id) });
}

/** The game stores of all worlds, each opened on first use. */
export class GameStores {
  readonly #stores = new Map<string, GameStore>();

  constructor(readonly dir: string) {}

  store(world: string): GameStore {
    // The world id becomes a file name, so it must be a plain one.
    WorldIdSchema.parse(world);
    let store = this.#stores.get(world);
    if (!store) {
      store = new GameStore(path.join(this.dir, `${world}.sqlite`));
      this.#stores.set(world, store);
    }
    return store;
  }

  close(): void {
    for (const store of this.#stores.values()) store.close();
    this.#stores.clear();
  }
}
