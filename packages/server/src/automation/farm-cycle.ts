// One cycle of the farming loop: read the game, plan from what was read, and send the plan's
// attacks; in a dry run, take each one only as far as the game's confirmation page. Every
// cycle leaves farm.json in its run folder (data/runs/<runId>): what the plan started
// from, what it decided and why, and how each attack went, for looking back at decisions.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  createTranslator,
  message,
  unitList,
  type Attempt,
  type Command,
  type Confirmation,
  type CycleMode,
  type FarmMode,
  type FarmPlan,
  type GameVillage,
  type Message,
  type OutOfRange,
  type PlannedAttack,
  type TranslationKey,
  type UnitCounts,
  type UnitLimits,
  type WorldConfig,
} from '@druid/shared';
import { errorMessage, toUserMessage } from '../errors';
import {
  attackStrength,
  fightingShare,
  lossesAgainst,
  wallDefence,
  winsWithoutLosses,
} from '../game/battle';
import { homecomingsOf, nextWake, type Homecoming, type Wake } from '../game/farm-schedule';
import { farmSituation, type FarmSituation } from '../game/farming';
import type { GameStore } from '../game/game-store';
import {
  farmPlan,
  knownVillages,
  moraleAgainst,
  type KnownVillage,
  type PlanInputs,
} from '../game/plan';
import { relicsFoundOn, RELICS_PER_DAY } from '../game/relics';
import { polishDay } from '../util/polish-time';
import type { MapMirror } from '../map/map-mirror';
import type { JobContext, RunTask } from './controller';
import { parseConfirmation, parseRallyPoint, parseRelics, placeRefusal } from './game-pages';
import { accountIn, withGame, type GamePage, type GamePages } from './game-session';
import {
  ensureWorldConfig,
  readAccount,
  restDruidTab,
  sessionOptions,
  type GameToRead,
  type ReadGameOptions,
} from './read-game';

/** Looked at again this soon when the map or the world's settings aren't there yet. */
const NOT_READY_MS = 10 * 60_000;
/** Looked at again this soon when an attack showed the plan was out of date. */
const RECHECK_MS = 2 * 60_000;
/** How far the game's trip time may be from Druid's before the log says so. */
const DURATION_TOLERANCE_S = 5;

export interface FarmCycleOptions extends ReadGameOptions {
  mirror: MapMirror;
}

export interface CycleHooks {
  /**
   * The loop's mode now: the user may change it while a cycle runs. Turned off, the cycle
   * stops before its next attack.
   */
  mode(): FarmMode;
  /** Whether Druid is closing: the cycle stops before its next attack. */
  closing(): boolean;
  /** The cycle's result, when it ends without an error. */
  done(result: CycleResult): void;
}

export interface CycleResult {
  mode: CycleMode;
  sent: number;
  tried: number;
  skipped: number;
  next: NextCycle;
}

/** When the next cycle should be, and why. */
export interface NextCycle {
  at: Date;
  reason: Wake['reason'] | 'recheck' | 'notReady';
  village?: GameVillage;
}

export function farmCycleTask(
  options: FarmCycleOptions,
  target: GameToRead,
  hooks: CycleHooks,
): RunTask {
  const mode: CycleMode = hooks.mode() === 'live' ? 'live' : 'dry';
  return {
    title: message(mode === 'live' ? 'runs.farm' : 'runs.farmDry', { world: target.worldName }),
    job: (ctx) => farmCycle(ctx, options, target, mode, hooks),
  };
}

/** Why the loop looks at the game again then, as the UI shows it. */
export function nextCycleMessage(next: NextCycle): Message {
  const village = next.village && villageLabel(next.village);
  switch (next.reason) {
    case 'return':
      return village
        ? message('farm.nextReason.return', { village })
        : message('farm.nextReason.heartbeat');
    case 'lootable':
      return village
        ? message('farm.nextReason.lootable', { village })
        : message('farm.nextReason.heartbeat');
    case 'recheck':
      return message('farm.nextReason.recheck');
    case 'notReady':
      return message('farm.nextReason.notReady');
    case 'heartbeat':
      return message('farm.nextReason.heartbeat');
  }
}

async function farmCycle(
  ctx: JobContext,
  options: FarmCycleOptions,
  target: GameToRead,
  mode: CycleMode,
  hooks: CycleHooks,
): Promise<void> {
  const now = options.now ?? (() => new Date());
  const log: CycleLog = {
    version: 1,
    runId: ctx.runId,
    world: target.world,
    username: target.username,
    mode,
    startedAt: now().toISOString(),
    finishedAt: null,
    read: null,
    situation: null,
    model: null,
    known: [],
    plan: null,
    attempts: [],
    next: null,
    error: null,
  };
  try {
    const account = await accountIn(options.accounts, target.username, {
      id: target.world,
      name: target.worldName,
    });
    const store = options.games.store(target.world);
    await ensureWorldConfig(ctx, store, options, target.world);
    const session = {
      account,
      world: target.world,
      botCheck: { solved: 'errors.farmBotCheckSolved', unsolved: 'errors.farmBotCheck' },
    } as const;
    const result = await withGame(
      ctx,
      sessionOptions(options, target.world),
      session,
      async (game) => {
        try {
          const own = { ...target, username: account.username };
          const read = await readAccount(ctx, game, store, own, options);
          await countRelics(ctx, game, store, own.username, read.playerId, now);
          log.read = {
            playerId: read.playerId,
            villages: read.villages.map((village) => village.village.id),
            newReports: read.newReports,
          };
          const result = await planAndSend(ctx, {
            game,
            store,
            options,
            target: own,
            mode,
            hooks,
            log,
          });
          // Turned off, the player may be about to look at the game in Druid's tab: it
          // stays put. Closing, Druid closes the window anyway.
          if (hooks.mode() !== 'off' && !hooks.closing()) {
            await restDruidTab(ctx, game, { appUrl: options.appUrl?.(), nextAt: result.next.at });
          }
          return result;
        } catch (error) {
          log.error = { message: toUserMessage(error), detail: errorMessage(error) };
          // The page it happened on, to see what the game showed.
          const html = await game.page.content().catch(() => '');
          log.error.page = await savePage(ctx, 'error', html);
          throw error;
        }
      },
    );
    hooks.done(result);
  } catch (error) {
    log.error ??= { message: toUserMessage(error), detail: errorMessage(error) };
    throw error;
  } finally {
    log.finishedAt = now().toISOString();
    try {
      await writeFile(path.join(ctx.paths.dir, 'farm.json'), `${JSON.stringify(log, null, 2)}\n`);
    } catch (error) {
      ctx.log('warn', message('logs.farmLogFailed', { detail: errorMessage(error) }));
    }
  }
}

/**
 * Relic hunting: how many relics the player found today, from the treasury. It is looked
 * at until the day's limit is reached, and then not again until midnight. The player's
 * relics are kept as well, to count the tries each took (see relicDay).
 */
async function countRelics(
  ctx: JobContext,
  game: GamePages,
  store: GameStore,
  username: string,
  playerId: number,
  now: () => Date,
): Promise<void> {
  if (!ctx.settings.farming.relicHunting || !store.worldConfig()?.relics) return;
  const day = polishDay(now().getTime());
  if ((store.relicsFound(username, day) ?? 0) >= RELICS_PER_DAY) return;
  const relics = await ctx.step(message('steps.readRelics'), async () => {
    const { html } = await game.open({ screen: 'relic_system' });
    return parseRelics(html);
  });
  store.saveRelicFinds(
    username,
    relics
      .filter((relic) => !relic.waiting && relic.discoveredBy === playerId)
      .map(({ id, name, acquiredAt }) => ({ id, name, acquiredAt })),
  );
  const found = relicsFoundOn(relics, playerId, day);
  store.saveRelicsFound(username, day, found, now());
  ctx.log('info', message('logs.relicsFound', { found, limit: RELICS_PER_DAY }));
}

interface CycleParts {
  game: GamePages;
  store: GameStore;
  options: FarmCycleOptions;
  target: GameToRead;
  mode: CycleMode;
  hooks: CycleHooks;
  log: CycleLog;
}

async function planAndSend(ctx: JobContext, parts: CycleParts): Promise<CycleResult> {
  const { game, store, options, target, mode, hooks, log } = parts;
  const now = options.now ?? (() => new Date());
  const i18n = createTranslator(ctx.settings.language);
  const outcome = { mode, sent: 0, tried: 0, skipped: 0 };
  const notReady = (): CycleResult => {
    const next: NextCycle = { at: new Date(now().getTime() + NOT_READY_MS), reason: 'notReady' };
    log.next = loggedNext(next);
    return { ...outcome, next };
  };
  if (!(await options.mirror.has(target.world))) {
    ctx.log('warn', message('logs.farmNoMap'));
    return notReady();
  }
  const map = options.mirror.store(target.world);
  const settings = ctx.settings.farming;
  const situation = farmSituation({ store, map, username: target.username, settings, now: now() });
  if (!situation) {
    ctx.log('warn', message('logs.farmNoConfig'));
    return notReady();
  }
  const { inputs } = situation;
  const plan = await ctx.step(message('steps.planAttacks'), () =>
    Promise.resolve(farmPlan(inputs)),
  );
  describeSituation(log, situation, plan);
  const order = unitOrderOf(inputs.config);
  const units = (counts: UnitCounts) => unitList(counts, order, i18n.t);
  ctx.log(
    'info',
    plan.attacks.length > 0
      ? message('logs.farmPlanned', { count: plan.attacks.length, units: units(inputs.home) })
      : message(
          Object.keys(inputs.home).length > 0 ? 'logs.farmNothingWorth' : 'logs.farmNothingHome',
        ),
  );

  const sentUnits: UnitCounts = {};
  const triedUnits: UnitCounts = {};
  const tried: Homecoming[] = [];
  let recheck = false;
  for (const [index, attack] of plan.attacks.entries()) {
    const current = hooks.mode();
    if (current === 'off') {
      ctx.log('info', message('logs.farmTurnedOff'));
      break;
    }
    if (hooks.closing()) {
      ctx.log('info', message('logs.farmClosing'));
      break;
    }
    const live = current === 'live';
    const village = villageLabel(attack.village);
    const result = await ctx.step(
      message(stepKey(live, attack.kind === 'scout'), { village }),
      () => attemptAttack(game, { attack, situation, live, now }),
    );
    const page = result.page ? await savePage(ctx, `attempt-${index + 1}`, result.page) : null;
    const attempt = store.saveAttempt({
      runId: ctx.runId,
      username: target.username,
      outcome: result.outcome,
      reason: result.reason,
      at: result.at.toISOString(),
      villageId: situation.own.village.id,
      attack,
      confirmation: result.confirmation,
      commandId: result.command?.id ?? null,
      arrivesAt: result.arrivesAt?.toISOString() ?? null,
      returnsAt: result.returnsAt?.toISOString() ?? null,
      report: null,
    });
    const plannedSeconds = Math.round(
      (Date.parse(attack.arrivesAt) - Date.parse(plan.generatedAt)) / 1000,
    );
    log.attempts.push({ ...attempt, plannedOneWaySeconds: plannedSeconds, page });
    const details = {
      village,
      units: units(attack.units),
      expected: attack.expected,
      capacity: attack.capacity,
      time: result.arrivesAt ? i18n.formatTime(result.arrivesAt.toISOString()) : '',
    };
    switch (result.outcome) {
      case 'sent':
        outcome.sent++;
        if (result.command) store.saveCommand(result.command);
        addUnits(sentUnits, attack.units);
        ctx.log(
          'info',
          message(attack.kind === 'scout' ? 'logs.scoutSent' : 'logs.attackSent', details),
        );
        break;
      case 'dry':
        outcome.tried++;
        addUnits(triedUnits, attack.units);
        if (result.returnsAt)
          tried.push({ at: result.returnsAt.getTime(), village: attack.village });
        ctx.log(
          'info',
          message(attack.kind === 'scout' ? 'logs.scoutTried' : 'logs.attackTried', details),
        );
        break;
      case 'skipped':
      case 'failed':
        outcome.skipped++;
        ctx.log(
          result.outcome === 'failed' ? 'error' : 'warn',
          message(result.outcome === 'failed' ? 'logs.attackFailed' : 'logs.attackSkipped', {
            village,
            reason: result.reason ? i18n.message(result.reason) : '',
          }),
        );
        break;
    }
    const shown = result.confirmation?.durationSeconds;
    if (shown !== undefined && Math.abs(shown - plannedSeconds) > DURATION_TOLERANCE_S) {
      ctx.log(
        'warn',
        message('logs.durationDiffers', {
          village,
          game: clockDuration(shown),
          druid: clockDuration(plannedSeconds),
        }),
      );
    }
    if (result.stop) {
      recheck = true;
      break;
    }
  }

  // The units sent are no longer at home, as the next read will show too.
  if (Object.keys(sentUnits).length > 0) {
    store.saveVillage(inputs.playerId, {
      ...situation.own,
      home: subtractUnits(situation.own.home, sentUnits),
    });
  }
  const at = now();
  const after = farmSituation({ store, map, username: target.username, settings, now: at });
  // While the loop sends, what it could use now, for how much of the time it farms.
  if (after && hooks.mode() === 'live' && !hooks.closing()) {
    store.saveFarmSample(target.username, {
      at: at.getTime(),
      allotted: addedUnits(after.inputs.home, after.farmingOut),
      out: after.farmingOut,
    });
  }
  const next: NextCycle = recheck
    ? { at: new Date(at.getTime() + RECHECK_MS), reason: 'recheck' }
    : whenNext(after, at, triedUnits, tried);
  log.next = loggedNext(next);
  ctx.log(
    'info',
    message('logs.nextCycle', {
      time: i18n.formatTime(next.at.toISOString()),
      reason: i18n.message(nextCycleMessage(next)),
    }),
  );
  return { ...outcome, next };
}

/**
 * When to look at the game next, from what is there after this cycle's attacks. In a dry
 * run nothing went, but the units tried are taken as gone until they would be back, and
 * the villages tried as having an attack on its way.
 */
function whenNext(
  after: FarmSituation | null,
  at: Date,
  triedUnits: UnitCounts,
  tried: Homecoming[],
): NextCycle {
  if (!after) return { at: new Date(at.getTime() + NOT_READY_MS), reason: 'notReady' };
  const left = subtractUnits(after.inputs.home, triedUnits);
  const triedVillages = new Set(tried.map((home) => home.village.id));
  const villages = after.inputs.villages.filter((village) => !triedVillages.has(village.id));
  return nextWake({
    now: at.getTime(),
    homecomings: [...homecomingsOf(after.commands), ...tried],
    attackAt: (moment) =>
      // Scouts go out with the next cycle anyway: they don't wake the loop.
      farmPlan({ ...after.inputs, home: left, villages, now: new Date(moment) }).attacks.find(
        (attack) => attack.kind !== 'scout',
      )?.village,
  });
}

/** How one attack went. */
interface AttemptResult {
  outcome: 'sent' | 'dry' | 'skipped' | 'failed';
  reason: Message | null;
  at: Date;
  confirmation: Confirmation | null;
  /** The game's command, once sent. */
  command?: Command;
  arrivesAt?: Date;
  returnsAt?: Date;
  /** The page it ended on, kept with the run when it went wrong. */
  page?: string;
  /** What the game showed means the plan is out of date: nothing more is sent now. */
  stop?: boolean;
}

/**
 * Takes one planned attack to the game's confirmation page and checks it there: the right
 * target, still barbarian (or a whitelisted player's), the units, and strong enough at the
 * strength and morale the game shows. Then sends it, or in a dry run leaves it there.
 */
async function attemptAttack(
  game: GamePages,
  {
    attack,
    situation,
    live,
    now,
  }: { attack: PlannedAttack; situation: FarmSituation; live: boolean; now: () => Date },
): Promise<AttemptResult> {
  const { own, inputs, whitelist } = situation;
  const villageId = own.village.id;
  const skipped = (reason: Message, confirmation: Confirmation | null): AttemptResult => ({
    outcome: 'skipped',
    reason,
    at: now(),
    confirmation,
  });
  const place = await game.open({ village: villageId, screen: 'place', target: attack.village.id });
  const rallyPoint = parseRallyPoint(place.html);
  if (Object.entries(attack.units).some(([unit, count]) => (rallyPoint.home[unit] ?? 0) < count)) {
    // Someone sent troops from the village since the game was read.
    return { ...skipped(message('farm.reason.unitsMissing'), null), stop: true };
  }
  const known = new Set(rallyPoint.commands.map((row) => row.id));
  const coordinates = {
    x: Number(await game.page.locator('#inputx').inputValue()),
    y: Number(await game.page.locator('#inputy').inputValue()),
  };
  if (coordinates.x !== attack.village.x || coordinates.y !== attack.village.y) {
    return failed('farm.reason.wrongTarget', now, place.html);
  }

  // As a player would: the units into the form, then "Napad".
  const confirmPage = await game.submit(async (page) => {
    for (const [unit, count] of Object.entries(attack.units)) {
      await page.locator(`#unit_input_${unit}`).fill(String(count));
    }
    await page.locator('#target_attack').click();
  });
  const refusal = placeRefusal(confirmPage.html);
  if (refusal !== undefined) {
    return {
      ...skipped(message('farm.reason.gameRefused', { detail: refusal }), null),
      page: confirmPage.html,
    };
  }
  const shown = parseConfirmation(confirmPage.html);
  const confirmation: Confirmation = {
    playerId: shown.target.playerId,
    durationSeconds: shown.durationSeconds,
    morale: shown.morale,
    strength: shown.strength,
  };
  if (shown.target.village.id !== attack.village.id) {
    return { ...failed('farm.reason.wrongTarget', now, confirmPage.html), confirmation };
  }
  if (!sameUnits(shown.units, attack.units)) {
    return { ...failed('farm.reason.unitsChanged', now, confirmPage.html), confirmation };
  }
  const owner = shown.target.playerId;
  if (owner === inputs.playerId || (owner !== 0 && !whitelist.includes(owner))) {
    return skipped(message('farm.reason.ownerChanged'), confirmation);
  }
  // The plan counted on the village's faith; the game's figure, with the morale, decides.
  const share = (shown.strength / 100) * (shown.morale / 100);
  const defence = wallDefence(attack.wall);
  if (
    // A lone scout doesn't fight: only a raid needs the strength.
    attack.kind !== 'scout' &&
    share < fightingShare(inputs.faith) &&
    (defence === undefined || !winsWithoutLosses(attack.units, defence, inputs.config, share))
  ) {
    const reason = message('farm.reason.tooWeak', {
      strength: shown.strength,
      morale: shown.morale,
    });
    return skipped(reason, confirmation);
  }

  const at = now();
  const oneWay = shown.durationSeconds * 1000;
  if (!live) {
    return {
      outcome: 'dry',
      reason: null,
      at,
      confirmation,
      arrivesAt: new Date(at.getTime() + oneWay),
      returnsAt: new Date(at.getTime() + 2 * oneWay),
    };
  }

  const sentPage = await game.submit((page) => page.locator('#troop_confirm_submit').click());
  const label = `(${attack.village.x}|${attack.village.y})`;
  const newCommand = (shownPage: GamePage) =>
    rallyPointOf(shownPage)?.commands.find(
      (row) => !known.has(row.id) && row.type === 'attack' && row.label.includes(label),
    );
  // The game goes back to the rally point, which lists the attack among the movements.
  const row =
    newCommand(sentPage) ?? newCommand(await game.open({ village: villageId, screen: 'place' }));
  if (!row) {
    return {
      ...failed('farm.reason.notListed', now, sentPage.html),
      at,
      confirmation,
      stop: true,
    };
  }
  const returnsAt = new Date(row.arrivesAt.getTime() + oneWay);
  return {
    outcome: 'sent',
    reason: null,
    at,
    confirmation,
    arrivesAt: row.arrivesAt,
    returnsAt,
    command: {
      id: row.id,
      type: 'attack',
      villageId,
      target: attack.village,
      targetPlayerId: owner,
      departedAt: new Date(row.arrivesAt.getTime() - oneWay).toISOString(),
      arrivesAt: row.arrivesAt.toISOString(),
      returnsAt: returnsAt.toISOString(),
      units: attack.units,
    },
  };
}

/** The step an attack is shown as: sent or tried, a raid or a lone scout. */
function stepKey(live: boolean, scouting: boolean): TranslationKey {
  if (scouting) return live ? 'steps.sendScout' : 'steps.tryScout';
  return live ? 'steps.sendAttack' : 'steps.tryAttack';
}

function failed(key: TranslationKey, now: () => Date, page: string): AttemptResult {
  return { outcome: 'failed', reason: message(key), at: now(), confirmation: null, page };
}

function rallyPointOf(page: GamePage) {
  try {
    return page.data.screen === 'place' ? parseRallyPoint(page.html) : undefined;
  } catch {
    return undefined;
  }
}

function sameUnits(a: UnitCounts, b: UnitCounts): boolean {
  const units = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...units].every((unit) => (a[unit] ?? 0) === (b[unit] ?? 0));
}

function addUnits(total: UnitCounts, units: UnitCounts): void {
  for (const [unit, count] of Object.entries(units)) total[unit] = (total[unit] ?? 0) + count;
}

function addedUnits(a: UnitCounts, b: UnitCounts): UnitCounts {
  const total = { ...a };
  addUnits(total, b);
  return total;
}

function subtractUnits(from: UnitCounts, units: UnitCounts): UnitCounts {
  const left: UnitCounts = {};
  for (const [unit, count] of Object.entries(from)) {
    const remaining = count - (units[unit] ?? 0);
    if (remaining > 0) left[unit] = remaining;
  }
  return left;
}

function unitOrderOf(config: WorldConfig): string[] {
  return config.units.map((unit) => unit.id).filter((id) => id !== 'militia');
}

/** "Wioska barbarzyńska (481|540)", as the game names a village. */
function villageLabel({ name, x, y }: GameVillage): string {
  return `${name} (${x}|${y})`;
}

/** "0:32:27", as the game shows a trip. */
function clockDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Saves a page of the game with the run, to see later what the game showed. */
async function savePage(ctx: JobContext, name: string, html: string): Promise<string | null> {
  if (!html) return null;
  try {
    const dir = path.join(ctx.paths.dir, 'pages');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${name}.html`), html);
    return `pages/${name}.html`;
  } catch (error) {
    ctx.log('warn', message('logs.farmLogFailed', { detail: errorMessage(error) }));
    return null;
  }
}

// What farm.json holds. Field names are English and times ISO, for reading it later
// alongside the code; nothing in it is shown in the UI.

interface CycleLog {
  version: 1;
  runId: string;
  world: string;
  username: string;
  /** What the cycle started as; the user may have changed it while it ran. */
  mode: CycleMode;
  startedAt: string;
  finishedAt: string | null;
  read: { playerId: number; villages: number[]; newReports: number } | null;
  /** Everything the plan started from. */
  situation: LoggedSituation | null;
  /** What the estimates rest on, measured from the reports. */
  model: LoggedModel | null;
  /** What the model believes about every village it has reports on, at the plan's moment. */
  known: KnownVillage[];
  plan: {
    attacks: ExplainedAttack[];
    ranking: FarmPlan['ranking'];
    excluded: FarmPlan['excluded'];
    dry: number;
    scouting: FarmPlan['scouting'];
    relics: FarmPlan['relics'];
  } | null;
  /** How each attack went, in the order they were tried. */
  attempts: LoggedAttempt[];
  next: { at: string; reason: NextCycle['reason']; village: GameVillage | null } | null;
  error: { message: Message; detail: string; page?: string | null } | null;
}

interface LoggedSituation {
  now: string;
  settings: PlanInputs['settings'];
  world: WorldConfig;
  playerId: number;
  village: GameVillage;
  faith: boolean;
  /** At home as read, the user's limits, what is out farming, and what the plan may use. */
  home: UnitCounts;
  limits: UnitLimits;
  farmingOut: UnitCounts;
  pool: UnitCounts;
  away: UnitCounts;
  commands: Command[];
  whitelist: number[];
  /** Left out for now after the game refused an attack on them. */
  refused: number[];
  /** The morale against each whitelisted player, by id, that attacks on them are sized to. */
  morale: Record<number, number>;
  /** Whitelisted players the points rule keeps out of range for now. */
  outOfRange: readonly OutOfRange[];
  /** The population an attack on a player must have at least. */
  playerAttack: number;
  /** Barbarian villages and whitelisted players' villages on the map. */
  farmable: number;
  reports: number;
}

interface LoggedModel {
  halfLife: { hours: number; comparisons: number };
  /** What a first attack on a village typically brings back: where stale news tends to. */
  firstVisits: { haul: number; visits: number };
  typicalBuildings: object;
  worldSpeed: number;
  /** Every report that showed exactly what a village held, against what was predicted. */
  comparisons: object[];
}

/** A planned attack with why it is the size it is. */
interface ExplainedAttack extends PlannedAttack {
  /**
   * The wall's defence it is made to beat, at the worst luck, with this share of strength;
   * null for a lone scout, which doesn't fight.
   */
  defence: number | null;
  share: number;
  strengthAtWorstLuck: number;
  lossesAtWorstLuck: UnitCounts | null;
}

type LoggedAttempt = Attempt & {
  /** The trip one way as the plan worked it out, to compare with the game's. */
  plannedOneWaySeconds: number;
  /** The page it ended on, when it went wrong (pages/…html in the run folder). */
  page: string | null;
};

function describeSituation(log: CycleLog, situation: FarmSituation, plan: FarmPlan): void {
  const { inputs } = situation;
  const share = fightingShare(inputs.faith);
  log.situation = {
    now: inputs.now.toISOString(),
    settings: inputs.settings,
    world: inputs.config,
    playerId: inputs.playerId,
    village: inputs.village,
    faith: inputs.faith,
    home: situation.home,
    limits: situation.limits,
    farmingOut: situation.farmingOut,
    pool: inputs.home,
    away: inputs.away,
    commands: situation.commands,
    whitelist: situation.whitelist,
    refused: situation.refused,
    morale: Object.fromEntries(inputs.morale),
    outOfRange: inputs.outOfRange,
    playerAttack: inputs.playerAttack,
    farmable: inputs.villages.length,
    reports: situation.reports,
  };
  log.model = {
    halfLife: inputs.model.halfLife,
    firstVisits: inputs.model.firstVisits,
    typicalBuildings: inputs.model.context.typicalBuildings,
    worldSpeed: inputs.model.context.worldSpeed,
    comparisons: inputs.model.comparisons,
  };
  log.known = knownVillages(inputs);
  log.plan = {
    attacks: plan.attacks.map((attack) => {
      const defence = attack.kind === 'scout' ? null : (wallDefence(attack.wall) ?? null);
      // On a player's village it keeps only the morale's share of its strength.
      const kept = share * moraleAgainst(inputs, attack.playerId);
      return {
        ...attack,
        defence,
        share: kept,
        strengthAtWorstLuck: Math.round(attackStrength(attack.units, inputs.config, kept)),
        lossesAtWorstLuck:
          defence === null ? null : lossesAgainst(attack.units, defence, inputs.config, kept),
      };
    }),
    ranking: plan.ranking,
    excluded: plan.excluded,
    dry: plan.dry,
    scouting: plan.scouting,
    relics: plan.relics,
  };
}

function loggedNext(next: NextCycle): CycleLog['next'] {
  return { at: next.at.toISOString(), reason: next.reason, village: next.village ?? null };
}
