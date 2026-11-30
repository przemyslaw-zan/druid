import {
  accountKey,
  createTranslator,
  message,
  type Command,
  type GameVillage,
  type OwnVillage,
} from '@druid/shared';
import { errorMessage, UserFacingError } from '../errors';
import type { GameStore, GameStores } from '../game/game-store';
import { fetchWorldConfig } from '../game/world-config';
import { plemionaWorldUrl, type MapMirror } from '../map/map-mirror';
import type { AccountStore } from '../storage/account-store';
import type { GameIcons } from '../storage/game-icons';
import type { BrowserWindows } from './browser-windows';
import type { JobContext, RunTask } from './controller';
import {
  parseChurchInfluence,
  parseCommand,
  parseRallyPoint,
  parseReport,
  parseGameIcons,
  parseReportList,
  pageNotRecognised,
  type GameData,
  type RallyPoint,
} from './game-pages';
import { accountIn, withGame, type GamePages, type GameSessionOptions } from './game-session';
import { PLEMIONA_URL } from './plemiona';
import { restingPage } from './resting-page';

export { BOT_CHECK_WAIT_MS } from './game-session';

export interface ReadGameOptions {
  accounts: AccountStore;
  games: GameStores;
  /** The map, which knows the account's other villages once it has more than one. */
  mirror?: MapMirror;
  /** The app always uses plemiona.pl; tests point these at a fake copy of the game. */
  siteUrl?: string;
  worldUrl?: (world: string) => string;
  /** The accounts' browser windows, which stay open between tasks. */
  windows: BrowserWindows;
  /** For the world's public settings. */
  fetch?: typeof fetch;
  /** Draws the player's eye to the account's browser window (see GameSessionOptions). */
  attention?: (profileDir: string) => void;
  /** Where the game's icons are kept, once a page has shown where to get them. */
  icons?: GameIcons;
  /** Druid's UI, for the resting page's link to it; none where unknown. */
  appUrl?: () => string | undefined;
  /** When the account's farming loop next starts a cycle in the world, if it waits for one. */
  nextCycleAt?: (world: string, username: string) => Date | null;
  pauseMs?: number;
  botCheckWaitMs?: number;
  now?: () => Date;
}

export interface GameToRead {
  username: string;
  world: string;
  /** As the site names it, e.g. "Świat 236". */
  worldName: string;
}

/**
 * Reads the game on an account: the units in each of its villages, their troop movements
 * and the attack reports not read before. It only opens pages; nothing is sent. If the game
 * shows its bot check, Druid stops and leaves the check to the player in its window.
 */
export function readGameTask(options: ReadGameOptions, target: GameToRead): RunTask {
  return {
    title: message('runs.readGame', { world: target.worldName }),
    job: (ctx) => readGame(ctx, options, target),
  };
}

async function readGame(ctx: JobContext, options: ReadGameOptions, target: GameToRead) {
  const account = await accountIn(options.accounts, target.username, {
    id: target.world,
    name: target.worldName,
  });
  const store = options.games.store(target.world);
  await ensureWorldConfig(ctx, store, options, target.world);
  await withGame(
    ctx,
    sessionOptions(options, target.world),
    {
      account,
      world: target.world,
      botCheck: { solved: 'errors.botCheckSolved', unsolved: 'errors.botCheck' },
    },
    async (game) => {
      const own = { ...target, username: account.username };
      await readAccount(ctx, game, store, own, options);
      await restDruidTab(ctx, game, {
        appUrl: options.appUrl?.(),
        nextAt: options.nextCycleAt?.(target.world, account.username) ?? null,
      });
    },
  );
}

/**
 * Ends a task with Druid's tab on its resting page (see GamePages.rest): between tasks it
 * always shows the same page, which marks the tab as Druid's, counts down to the next task
 * and opens the game, or Druid, in a new tab.
 */
export async function restDruidTab(
  ctx: JobContext,
  game: GamePages,
  { appUrl, nextAt }: { appUrl: string | undefined; nextAt: Date | null },
): Promise<void> {
  const { language } = ctx.settings;
  const page = restingPage(createTranslator(language), language, {
    gameUrl: game.gameUrl,
    appUrl,
    nextAt,
  });
  await ctx.step(message('steps.rest'), () => game.rest(page));
}

/** How a task opens the account's game, from the reading options. */
export function sessionOptions(options: ReadGameOptions, world: string): GameSessionOptions {
  return {
    accounts: options.accounts,
    siteUrl: options.siteUrl ?? PLEMIONA_URL,
    worldUrl: (options.worldUrl ?? plemionaWorldUrl)(world),
    windows: options.windows,
    pauseMs: options.pauseMs,
    botCheckWaitMs: options.botCheckWaitMs,
    attention: options.attention,
  };
}

/** Fetches the world's public settings unless they are known; the game is read without them. */
export async function ensureWorldConfig(
  ctx: JobContext,
  store: GameStore,
  options: ReadGameOptions,
  world: string,
): Promise<void> {
  if (store.worldConfig()) return;
  const now = options.now ?? (() => new Date());
  await ctx.step(message('steps.readWorldConfig'), async () => {
    try {
      const worldUrl = (options.worldUrl ?? plemionaWorldUrl)(world);
      store.saveWorldConfig(await fetchWorldConfig(worldUrl, options.fetch), now());
    } catch (error) {
      // Reading the game doesn't need it, and the next read tries again.
      ctx.log('warn', message('logs.worldConfigFailed', { detail: errorMessage(error) }));
    }
  });
}

/** What one read of the account's game found. */
export interface AccountRead {
  playerId: number;
  villages: OwnVillage[];
  newReports: number;
}

/**
 * Reads everything Druid keeps about the account's game: each village's units and troop
 * movements, which villages fight with faith, and the reports not read before.
 */
export async function readAccount(
  ctx: JobContext,
  game: GamePages,
  store: GameStore,
  target: GameToRead,
  options: ReadGameOptions,
): Promise<AccountRead> {
  const now = options.now ?? (() => new Date());
  const entered = await ctx.step(message('steps.enterWorld', { world: target.worldName }), () =>
    game.enter(),
  );
  if (accountKey(entered.player.name) !== accountKey(target.username)) {
    throw new UserFacingError(
      message('errors.wrongPlayer', { username: target.username, player: entered.player.name }),
    );
  }
  const playerId = entered.player.id;
  const read: VillageRead[] = [];
  for (const village of await ownVillages(entered, target.world, options.mirror)) {
    const label = `${village.name} (${village.x}|${village.y})`;
    const result = await ctx.step(message('steps.readVillage', { village: label }), () =>
      readVillage(game, store, village, now, options.icons),
    );
    read.push(result);
    ctx.log('info', message('logs.commandsRead', { village: label, count: result.commands }));
  }
  const faithful = await faithfulVillages(ctx, game, store, read);
  const villages = read.map(({ village }) => ({
    ...village,
    faith: faithful.has(village.village.id),
  }));
  for (const village of villages) store.saveVillage(playerId, village);
  const newReports = await ctx.step(message('steps.readReports'), () =>
    readReports(ctx, game, store, now),
  );
  store.linkReports();
  store.saveRead(target.username, playerId, now());
  return { playerId, villages, newReports };
}

/** A village's rally point as read, before its faith is known. */
interface VillageRead {
  village: OwnVillage;
  buildings: Record<string, number>;
  commands: number;
}

/**
 * The account's villages whose troops fight with faith. On a world with churches that is
 * what the churches' pages list as under their influence (troops from anywhere else fight
 * at half strength); on a world without them, every village.
 */
async function faithfulVillages(
  ctx: JobContext,
  game: GamePages,
  store: GameStore,
  read: readonly VillageRead[],
): Promise<Set<number>> {
  const all = new Set(read.map(({ village }) => village.village.id));
  // Unknown settings are taken as a world with churches: half strength is the safe guess.
  if (store.worldConfig()?.church === false) return all;
  const churches = read.filter(
    ({ buildings }) => (buildings.church ?? 0) > 0 || (buildings.church_f ?? 0) > 0,
  );
  const faithful = new Set<number>();
  if (churches.length === 0) return faithful;
  await ctx.step(message('steps.readChurches'), async () => {
    for (const { village, buildings } of churches) {
      const screen = (buildings.church ?? 0) > 0 ? 'church' : 'church_f';
      const { html } = await game.open({ village: village.village.id, screen });
      for (const id of parseChurchInfluence(html)) if (all.has(id)) faithful.add(id);
    }
  });
  return faithful;
}

/** The village the game opened in, then the account's other villages on the map. */
async function ownVillages(
  entered: GameData,
  world: string,
  mirror: MapMirror | undefined,
): Promise<GameVillage[]> {
  const onMap =
    mirror && (await mirror.has(world)) ? mirror.store(world).villagesOf(entered.player.id) : [];
  return [
    entered.village,
    ...onMap
      .filter((village) => village.id !== entered.village.id)
      .map(({ id, name, x, y }) => ({ id, name, x, y })),
  ];
}

/** Reads a village's rally point, and each troop movement not read before. */
async function readVillage(
  game: GamePages,
  store: GameStore,
  village: GameVillage,
  now: () => Date,
  icons: GameIcons | undefined,
): Promise<VillageRead> {
  const { html, data } = await game.open({ village: village.id, screen: 'place' });
  if (data.village.id !== village.id) throw pageNotRecognised('place');
  const rallyPoint = parseRallyPoint(html);
  // In the background: the read doesn't wait for the game's image servers.
  void icons?.save(parseGameIcons(html));
  const commands = await saveMovements(game, store, village, rallyPoint);
  return {
    village: {
      village: data.village,
      home: rallyPoint.home,
      faith: null,
      population: data.population,
      points: data.villagePoints,
      readAt: now().toISOString(),
    },
    buildings: data.buildings,
    commands: commands.length,
  };
}

/**
 * Saves the village's troop movements as its rally point lists them, opening each one not
 * read before (or changed since) for where it goes and with what.
 */
export async function saveMovements(
  game: GamePages,
  store: GameStore,
  village: GameVillage,
  rallyPoint: RallyPoint,
): Promise<Command[]> {
  const commands: Command[] = [];
  for (const row of rallyPoint.commands) {
    const arrivesAt = row.arrivesAt.toISOString();
    const known = store.command(row.id);
    if (known?.type === row.type && known.arrivesAt === arrivesAt) {
      commands.push(known);
      continue;
    }
    const returning = known && returnOf(known, row);
    if (returning) {
      commands.push(returning);
      continue;
    }
    const details = parseCommand(
      (await game.open({ village: village.id, screen: 'info_command', id: row.id, type: 'own' }))
        .html,
    );
    // The other end: the village attacked, or the one the troops are coming back from.
    const other =
      details.destination.village.id === village.id ? details.origin : details.destination;
    commands.push({
      id: row.id,
      type: row.type,
      villageId: village.id,
      target: other.village,
      targetPlayerId: other.playerId,
      departedAt: details.departedAt.toISOString(),
      arrivesAt,
      returnsAt: details.returnsAt?.toISOString() ?? null,
      units: details.units,
    });
  }
  store.saveCommands(village.id, commands);
  return commands;
}

/** How far the rally point's time may be from the one known: it shows whole seconds. */
const SAME_SECOND_MS = 2_000;

/**
 * An attack on its way back keeps its command id, now as a return due home when the attack
 * said it would be. What Druid knew of it says all its page would, so it isn't opened: one
 * page fewer for every attack (the user's question, 2026-11-29). The units are those that
 * went; Druid's attacks lose none.
 */
function returnOf(known: Command, row: RallyPoint['commands'][number]): Command | undefined {
  if (known.type !== 'attack' || row.type !== 'return' || known.returnsAt === null)
    return undefined;
  if (Math.abs(Date.parse(known.returnsAt) - row.arrivesAt.getTime()) > SAME_SECOND_MS) {
    return undefined;
  }
  return {
    ...known,
    type: 'return',
    departedAt: known.arrivesAt,
    arrivesAt: row.arrivesAt.toISOString(),
    returnsAt: null,
  };
}

/** The report folder Druid reads: "Nowe Raporty". */
const NEW_REPORTS = 0;

/**
 * Reads the attack reports in "Nowe Raporty" that haven't been read before, oldest first.
 * The folder lists reports newest first, so a page with a report read before means the
 * rest has been read too; reading oldest first keeps that true if a read stops halfway.
 * Returns how many were new.
 */
async function readReports(
  ctx: JobContext,
  game: GamePages,
  store: GameStore,
  now: () => Date,
): Promise<number> {
  // Only "Nowe Raporty" (folder 0): the Asystent Farmera's folder and the player's own
  // folders aren't Druid's business.
  const list = async (from: number) =>
    parseReportList(
      (await game.open({ screen: 'report', mode: 'attack', group_id: NEW_REPORTS, from })).html,
    );
  const unread = new Set<number>();
  let from = 0;
  let page = await list(from);
  for (;;) {
    const known = store.knownReports(page.ids);
    for (const id of page.ids) if (!known.has(id)) unread.add(id);
    const next = Math.min(...page.pages.filter((offset) => offset > from));
    if (known.size > 0 || !Number.isFinite(next)) break;
    from = next;
    page = await list(from);
  }

  const ids = [...unread].sort((a, b) => a - b);
  ctx.log(
    'info',
    ids.length > 0
      ? message('logs.newReports', { count: ids.length })
      : message('logs.noNewReports'),
  );
  for (const id of ids) {
    const { html } = await game.open({ screen: 'report', mode: 'attack', view: id });
    store.saveReport(parseReport(html, id), now());
  }
  return ids.length;
}
