// Everything Druid reads from the game itself: the pages of game.php on a world's server.
// Built from the real pages (November 2026), whose copies are in test/fixtures/game. When
// the game changes, fix the readers here, those copies and test/fake-plemiona.ts.
import {
  message,
  RESOURCES,
  type GameVillage,
  type Report,
  type Resources,
  type SpyInfo,
  type UnitCounts,
} from '@druid/shared';
import { parse, type HTMLElement } from 'node-html-parser';
import { z } from 'zod';
import { UserFacingError } from '../errors';
import { polishInstant } from '../util/polish-time';

/**
 * Where the game serves the icons Druid shows, by name, from the images on a page such as
 * the rally point: each unit's, e.g.
 * https://dspl.innogamescdn.com/asset/063e928d/graphic/unit/unit_spear.webp, and next to
 * them `header`, the sprite the game's stylesheet draws the header bar's icons from
 * (graphic/icons/header.webp), the resources among them.
 */
export function parseGameIcons(html: string): Record<string, string> {
  const icons: Record<string, string> = {};
  for (const [, url, unit] of html.matchAll(
    /(https:\/\/[^"'\s)]+\/graphic\/unit\/unit_([a-z_]+)\.(?:webp|png))/g,
  )) {
    if (url && unit) icons[unit] ??= url;
  }
  const any = Object.values(icons)[0];
  if (any) icons.header = `${any.slice(0, any.indexOf('/graphic/'))}/graphic/icons/header.webp`;
  return icons;
}

/** The game's page wasn't what Druid expected, e.g. because the game changed its layout. */
export function pageNotRecognised(page: string): UserFacingError {
  return new UserFacingError(message('errors.pageNotRecognised', { page }));
}

/** Who and where a game page is for, from the data every game page carries. */
export interface GameData {
  world: string;
  screen: string;
  player: { id: number; name: string };
  village: GameVillage;
  /** The village's building levels by the game's id, e.g. church_f for the first church. */
  buildings: Record<string, number>;
  /** The world's units, in the game's order. */
  units: string[];
  /** The village's population as the game counts it; null where the page doesn't say. */
  population: number | null;
  /** The village's points; null where the page doesn't say. */
  villagePoints: number | null;
}

const GameDataSchema = z.object({
  world: z.string(),
  screen: z.string(),
  player: z.object({ id: z.coerce.number().int(), name: z.string() }),
  village: z.object({
    id: z.coerce.number().int().positive(),
    name: z.string(),
    x: z.coerce.number().int(),
    y: z.coerce.number().int(),
    buildings: z.record(z.string(), z.coerce.number()).optional(),
    pop: z.coerce.number().int().nonnegative().optional(),
    points: z.coerce.number().int().nonnegative().optional(),
  }),
  units: z.array(z.string()),
});

const GAME_DATA_CALL = 'TribalWars.updateGameData(';

/** The page's game data; undefined for a page outside the game, such as the start page. */
export function readGameData(html: string): GameData | undefined {
  const call = html.indexOf(GAME_DATA_CALL);
  if (call === -1) return undefined;
  const json = jsonObjectAt(html, call + GAME_DATA_CALL.length);
  if (json === undefined) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return undefined;
  }
  const parsed = GameDataSchema.safeParse(data);
  if (!parsed.success) return undefined;
  const { buildings, pop, points, ...village } = parsed.data.village;
  return {
    ...parsed.data,
    village,
    buildings: buildings ?? {},
    population: pop ?? null,
    villagePoints: points ?? null,
  };
}

/**
 * The account's villages under a church's influence, from its page (screen=church): their
 * troops fight with full strength ("Twoje wioski pod wpływem tego kościoła").
 */
export function parseChurchInfluence(html: string): number[] {
  const table = parse(html).querySelector('#content_value .church_influence_table');
  if (!table) throw pageNotRecognised('church');
  return unique(
    table
      .querySelectorAll('a[href*="screen=info_village"]')
      .map((link) => queryNumber(link.getAttribute('href'), 'id'))
      .filter((id) => id !== undefined),
  );
}

// The game's bot check ("Ochrona botowa"), as the game's own script (BotProtect, in its
// game.js) shows it: from the page body's data-bot-protect, once the page has loaded.
// - "pending" adds a quest to the quest list on the left ("Ochrona botowa", marked "Nowe"),
//   whose dialog has the check; the game itself goes on meanwhile. Solved, the game takes
//   the quest away without reloading the page, whose body keeps its mark until the next.
// - Any other value ("forced", "throttled") blocks the game until it is solved: a box over
//   the page, with the rest blurred (.bot-protection-row, .bot-protection-blur).
// The script draws those after the page loads, so the page as first read may have only the
// body's mark. hCaptcha loads either way, so it tells nothing more. A full page rendered by
// the server has #bot_check, and the dialog is #popup_box_bot_protection.
const BLOCKING_ELEMENTS =
  '#bot_check, #popup_box_bot_protection, .bot-protection-row, .bot-protection-blur';
const QUEST = '#botprotection_quest';
const BLOCKING_SCRIPT =
  /BotProtect\.show\(\s*["'](?!pending)|"bot_protect"\s*:\s*"(?!pending)[a-z]/;
const QUEST_SCRIPT = /BotProtect\.show\(\s*["']pending|"bot_protect"\s*:\s*"pending/;

/** How the game asks for its bot check: blocking the game, or as a quest. */
export type BotCheck = 'blocking' | 'quest';

/** How the page asks for the game's bot check, if it does. */
export function botCheckOf(html: string): BotCheck | null {
  const root = parse(html);
  const state = root.querySelector('body')?.getAttribute('data-bot-protect') || null;
  if (
    BLOCKING_SCRIPT.test(html) ||
    (state !== null && state !== 'pending') ||
    root.querySelector(BLOCKING_ELEMENTS) !== null ||
    root.querySelectorAll('h2').some((heading) => /ochrona botowa/i.test(heading.text))
  ) {
    return 'blocking';
  }
  return state === 'pending' || QUEST_SCRIPT.test(html) || root.querySelector(QUEST) !== null
    ? 'quest'
    : null;
}

/** Whether the game asks the player to prove they aren't a bot, either way. */
export function botCheckShown(html: string): boolean {
  return botCheckOf(html) !== null;
}

/** Whether the page's quest list has the check's quest, as the game's script adds it. */
export function botCheckQuestShown(html: string): boolean {
  return parse(html).querySelector(QUEST) !== null;
}

/** One troop movement as the rally point lists it. */
export interface CommandRow {
  id: number;
  /** "attack", "return", "support", … */
  type: string;
  /** e.g. "Atak na Wioska barbarzyńska (480|541) K54" */
  label: string;
  arrivesAt: Date;
}

export interface RallyPoint {
  /** Units in the village, ready to send. */
  home: UnitCounts;
  /** The village's own troop movements ("Własne rozkazy"), soonest first. */
  commands: CommandRow[];
}

/** The rally point (screen=place): units at home and the village's troop movements. */
export function parseRallyPoint(html: string): RallyPoint {
  const root = parse(html);
  const form = root.querySelector('#command-data-form');
  if (!form) throw pageNotRecognised('place');
  const home: UnitCounts = {};
  for (const input of form.querySelectorAll('input.unitsInput[data-all-count]')) {
    const unit = input.getAttribute('name');
    const count = toInt(input.getAttribute('data-all-count'));
    if (unit && count) home[unit] = count;
  }
  const commands = root.querySelectorAll('#commands_outgoings tr.command-row').map((row) => {
    const id = toInt(row.querySelector('[data-command-id]')?.getAttribute('data-command-id'));
    const type = row.querySelector('[data-command-type]')?.getAttribute('data-command-type');
    const endsAt = toInt(row.querySelector('[data-endtime]')?.getAttribute('data-endtime'));
    if (!id || !type || !endsAt) throw pageNotRecognised('place');
    const milliseconds = toInt(row.querySelectorAll('td')[1]?.querySelector('.small')?.text) ?? 0;
    return {
      id,
      type,
      label: squash(row.querySelector('.quickedit-label')?.text ?? ''),
      arrivesAt: new Date(endsAt * 1000 + milliseconds),
    };
  });
  return { home, commands };
}

/**
 * What the game said when it refused a command on the rally point, e.g. "Nie masz
 * wystarczającej liczby jednostek"; undefined when it didn't.
 */
export function placeRefusal(html: string): string | undefined {
  const box = parse(html).querySelector('#content_value .error_box');
  const text = box && squash(box.text);
  return text || undefined;
}

/** The confirmation page (screen=place&try=confirm): what pressing "Wyślij atak" would send. */
export interface AttackConfirmation {
  /** "Cel": the village, and its owner as the game sees it now. */
  target: OwnedVillage;
  /** "Trwanie": the trip one way. */
  durationSeconds: number;
  /** In percent; 100 against barbarian villages. */
  morale: number;
  /** "Siła w walce jako agresor", in percent: 50 for troops outside a church's range. */
  strength: number;
  units: UnitCounts;
}

export function parseConfirmation(html: string): AttackConfirmation {
  const form = parse(html).querySelector('#content_value form#command-data-form');
  const anchor = form?.querySelector('.village_anchor[data-id]');
  const target = anchor && ownedVillageOf(anchor);
  const durationSeconds = toInt(
    form?.querySelector('#date_arrival [data-duration]')?.getAttribute('data-duration'),
  );
  const morale = form ? toInt(cellAfter(form, 'Morale:')?.text) : undefined;
  const strength = form
    ?.querySelectorAll('td')
    .map((cell) => /Siła w walce jako agresor:\s*(\d+)\s*%/.exec(squash(cell.text))?.[1])
    .find((percent) => percent !== undefined);
  if (
    !form?.querySelector('#troop_confirm_submit') ||
    !target ||
    !durationSeconds ||
    morale === undefined
  ) {
    throw pageNotRecognised('place&try=confirm');
  }
  const units: UnitCounts = {};
  for (const input of form.querySelectorAll('input[type="hidden"]')) {
    const name = input.getAttribute('name') ?? '';
    const count = Number(input.getAttribute('value'));
    if (isUnitField(name) && Number.isInteger(count) && count > 0) units[name] = count;
  }
  return {
    target,
    durationSeconds,
    morale,
    // Worlds without churches don't say; there troops fight at full strength.
    strength: strength === undefined ? 100 : Number(strength),
    units,
  };
}

/** The hidden fields of the confirmation form that aren't units. */
const NOT_UNITS = new Set(['attack', 'ch', 'cb', 'x', 'y', 'source_village', 'village', 'h']);

function isUnitField(name: string): boolean {
  return /^[a-z_]+$/.test(name) && !NOT_UNITS.has(name);
}

/** A village on a page, with its owner's player id (0 for a barbarian village). */
export interface OwnedVillage {
  village: GameVillage;
  playerId: number;
}

/** A troop movement in full, from its own page (screen=info_command). */
export interface CommandDetails {
  /** "Pochodzenie": where the troops set out from. */
  origin: OwnedVillage;
  /** "Cel": where they are going. */
  destination: OwnedVillage;
  departedAt: Date;
  arrivesAt: Date;
  /** When an attack's troops are expected back ("Przewidywany powrót"). */
  returnsAt: Date | null;
  units: UnitCounts;
}

export function parseCommand(html: string): CommandDetails {
  const content = parse(html).querySelector('#content_value');
  const [origin, destination] = (content?.querySelectorAll('.village_anchor[data-id]') ?? []).map(
    ownedVillageOf,
  );
  const bar = content?.querySelector('.command-progress-bar');
  const startedAt = toInt(bar?.getAttribute('data-starttime'));
  const endsAt = toInt(bar?.getAttribute('data-endtime'));
  if (!content || !origin || !destination || !startedAt || !endsAt) {
    throw pageNotRecognised('info_command');
  }
  const milliseconds = toInt(cellAfter(content, 'Przybycie:')?.querySelector('.small')?.text) ?? 0;
  const returnsAt = cellAfter(content, 'Przewidywany powrót:');
  return {
    origin,
    destination,
    departedAt: new Date(startedAt * 1000),
    arrivesAt: new Date(endsAt * 1000 + milliseconds),
    returnsAt: (returnsAt && parseGameTime(returnsAt.text)) ?? null,
    units: unitCounts(content.querySelectorAll('td.unit-item[data-unit-count]')) ?? {},
  };
}

function ownedVillageOf(anchor: HTMLElement): OwnedVillage | undefined {
  const village = villageOf(anchor);
  return village && { village, playerId: toInt(anchor.getAttribute('data-player')) ?? 0 };
}

/** One page of a report folder (screen=report). */
export interface ReportListPage {
  /** The reports on this page, newest first. */
  ids: number[];
  /** The "from" offsets of the folder's other pages. */
  pages: number[];
  /** This folder ("Nowe Raporty" is 0) and the account's other folders. */
  folder: number;
  folders: number[];
}

export function parseReportList(html: string): ReportListPage {
  const content = parse(html).querySelector('#content_value');
  if (!content) throw pageNotRecognised('report');
  const ids = content
    .querySelectorAll('#report_list .report-link[data-id]')
    .map((link) => toInt(link.getAttribute('data-id')))
    .filter((id) => id !== undefined);
  const pages = content
    .querySelectorAll('a.paged-nav-item[href]')
    .map((link) => queryNumber(link.getAttribute('href'), 'from'))
    .filter((from) => from !== undefined);
  const folder = toInt(
    content.querySelector('input[name="current_group_id"]')?.getAttribute('value'),
  );
  const folders = content
    .querySelectorAll('a[href*="group_id="]')
    .map((link) => link.getAttribute('href') ?? '')
    .filter((href) => !href.includes('view='))
    .map((href) => queryNumber(href, 'group_id'))
    .filter((id) => id !== undefined);
  return {
    ids: unique(ids),
    pages: unique(pages),
    folder: folder ?? 0,
    folders: unique([folder ?? 0, ...folders]),
  };
}

/** A relic in the account's treasury. */
export interface TreasuryRelic {
  id: number;
  /** As the game names it, quality first: "Tandetny topór". */
  name: string;
  /**
   * When the account got it, to the second: for one found in a battle, the battle's time
   * (its report has the milliseconds too).
   */
  acquiredAt: string;
  /** Who found it, or made it of three others; null where the page doesn't say. */
  discoveredBy: number | null;
  /** Taken with a conquered village: it waits there, inactive, before reaching the treasury. */
  waiting: boolean;
}

const RELIC_LIST_CALL = 'RelicSystem.Inventory.init(';
const TreasuryRelicSchema = z.object({
  id: z.coerce.number().int(),
  name: z.string().catch(''),
  /** Polish time, e.g. "2026-11-30 09:35:33". */
  acquired_at: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
  discovered_by_id: z.coerce.number().int().nullable().optional(),
  inactive_until: z.unknown().optional(),
});

/** The relics in the account's treasury (screen=relic_system), from the list the page builds. */
export function parseRelics(html: string): TreasuryRelic[] {
  const call = html.indexOf(RELIC_LIST_CALL);
  // The page writes "init( [".
  let from = call + RELIC_LIST_CALL.length;
  while (/\s/.test(html[from] ?? '')) from++;
  const json = call === -1 ? undefined : jsonValueAt(html, from);
  let data: unknown;
  try {
    data = json === undefined ? undefined : JSON.parse(json);
  } catch {
    data = undefined;
  }
  const parsed = z.array(TreasuryRelicSchema).safeParse(data);
  if (!parsed.success) throw pageNotRecognised('relic_system');
  return parsed.data.map((relic) => {
    const [year, month, day, hour, minute, second] = (relic.acquired_at.match(/\d+/g) ?? []).map(
      Number,
    );
    return {
      id: relic.id,
      name: relic.name,
      acquiredAt: new Date(
        polishInstant(year ?? 1970, month ?? 1, day ?? 1, hour, minute, second),
      ).toISOString(),
      discoveredBy: relic.discovered_by_id ?? null,
      waiting: relic.inactive_until !== undefined && relic.inactive_until !== null,
    };
  });
}

/** An attack report (screen=report&view=<id>). */
export function parseReport(html: string, id: number): Report {
  const content = parse(html).querySelector('#content_value');
  const attackerVillage = content?.querySelector('#attack_info_att .village_anchor[data-id]');
  const targetVillage = content?.querySelector('#attack_info_def .village_anchor[data-id]');
  const from = attackerVillage && villageOf(attackerVillage);
  const target = targetVillage && villageOf(targetVillage);
  const at = content && parseGameTime(cellAfter(content, 'Czas bitwy')?.text ?? '');
  if (!content || !targetVillage || !from || !target || !at) throw pageNotRecognised('report');

  const attackers = unitRows(content.querySelector('#attack_info_att_units'));
  const defenders = unitRows(content.querySelector('#attack_info_def_units'));
  return {
    id,
    at: at.toISOString(),
    from,
    target,
    targetPlayerId: toInt(targetVillage.getAttribute('data-player')) ?? 0,
    sent: attackers?.count ?? {},
    lost: attackers?.lost ?? {},
    defender: defenders ? { units: defenders.count, lost: defenders.lost } : null,
    loot: lootOf(content),
    spy: spyOf(content),
  };
}

function lootOf(content: HTMLElement): Report['loot'] {
  const row = rowHeaded(content.querySelector('#attack_results'), /^Łup/);
  const carried = row && /(\d[\d.]*)\s*\/\s*(\d[\d.]*)/.exec(row.text);
  if (!row || !carried) return null;
  return {
    resources: resourcesIn(row) ?? { wood: 0, stone: 0, iron: 0 },
    carried: toInt(carried[1]) ?? 0,
    capacity: toInt(carried[2]) ?? 0,
  };
}

/** What the scouts saw, or null when the report has no spying (no scout went, or none lived). */
function spyOf(content: HTMLElement): SpyInfo | null {
  const resourcesTable = content.querySelector('#attack_spy_resources');
  const buildingData = content.querySelector('#attack_spy_building_data');
  const away = content.querySelector('#attack_spy_away');
  if (!resourcesTable && !buildingData && !away) return null;

  const resourcesRow = rowHeaded(resourcesTable, /^Wyszpiegowane surowce/);
  let resources: Resources | null = null;
  if (resourcesRow) {
    resources =
      resourcesIn(resourcesRow) ??
      (/nie ma/i.test(resourcesRow.text) ? { wood: 0, stone: 0, iron: 0 } : null);
  }
  return {
    resources,
    buildings: buildingData ? buildingLevels(buildingData.getAttribute('value') ?? '') : null,
    unitsAway: away ? unitCounts(away.querySelectorAll('td.unit-item[data-unit-count]')) : null,
  };
}

const BuildingDataSchema = z.array(
  z.object({ id: z.string(), level: z.coerce.number().int().nonnegative() }),
);

/** Levels by building id from the report's building data; buildings at level 0 aren't listed. */
function buildingLevels(json: string): Record<string, number> | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = BuildingDataSchema.safeParse(data);
  if (!parsed.success) return null;
  return Object.fromEntries(parsed.data.map((building) => [building.id, building.level]));
}

/** The "Ilość" (units) and "Straty" (losses) rows of a report's units table. */
function unitRows(table: HTMLElement | null): { count: UnitCounts; lost: UnitCounts } | null {
  if (!table) return null;
  const rows = table.querySelectorAll('tr');
  const cellsOf = (label: RegExp) =>
    rows
      .find((row) => label.test(squash(row.querySelector('td')?.text ?? '')))
      ?.querySelectorAll('td.unit-item[data-unit-count]');
  const countCells = cellsOf(/^Ilość/);
  const lostCells = cellsOf(/^Straty/);
  const count = countCells && unitCounts(countCells);
  if (!count) return null;
  return { count, lost: (lostCells && unitCounts(lostCells)) ?? {} };
}

/** Counts from cells like <td class="unit-item unit-item-spear" data-unit-count="10">. */
function unitCounts(cells: HTMLElement[]): UnitCounts | null {
  const counts: UnitCounts = {};
  for (const cell of cells) {
    const unit = /\bunit-item-([a-z_]+)/.exec(cell.getAttribute('class') ?? '')?.[1];
    const value = cell.getAttribute('data-unit-count') ?? '';
    // A "?" means the report doesn't show this side's units.
    if (!/^\d+$/.test(value)) return null;
    if (unit && Number(value) > 0) counts[unit] = Number(value);
  }
  return counts;
}

/** Amounts shown as resource icons followed by numbers; null when there are none. */
function resourcesIn(element: HTMLElement): Resources | null {
  const found: Resources = { wood: 0, stone: 0, iron: 0 };
  let any = false;
  for (const icon of element.querySelectorAll('.icon.header')) {
    const resource = RESOURCES.find((name) => icon.classList.contains(name));
    const amount = toInt(icon.parentNode?.text);
    if (resource && amount !== undefined) {
      found[resource] = amount;
      any = true;
    }
  }
  return any ? found : null;
}

/** "Wioska barbarzyńska (480|541) K54" in a village link, with the id from its anchor. */
function villageOf(anchor: HTMLElement): GameVillage | undefined {
  const id = toInt(anchor.getAttribute('data-id'));
  const text = squash(anchor.querySelector('a')?.text ?? anchor.text);
  const match = /^(.*?)\s*\((\d{1,3})\|(\d{1,3})\)\s*(?:K\d+)?$/.exec(text);
  if (!id || !match) return undefined;
  return { id, name: match[1] ?? '', x: Number(match[2]), y: Number(match[3]) };
}

/** The cell after the one labelled `label`, e.g. the time after "Czas bitwy". */
function cellAfter(root: HTMLElement, label: string): HTMLElement | undefined {
  const cell = root.querySelectorAll('td').find((td) => squash(td.text) === label);
  return cell?.nextElementSibling ?? undefined;
}

/** The row of a table whose header cell matches `label`, e.g. "Łup:". */
function rowHeaded(table: HTMLElement | null, label: RegExp): HTMLElement | undefined {
  return table
    ?.querySelectorAll('tr')
    .find((row) => label.test(squash(row.querySelector('th')?.text ?? '')));
}

/**
 * A time as the game shows it, "27.11.26 14:40:27" optionally followed by ":306"
 * milliseconds. The game runs on Polish time, summer time included.
 */
export function parseGameTime(text: string): Date | undefined {
  const match =
    /(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})(?::(\d{1,3}))?/.exec(text);
  if (!match) return undefined;
  const [, day, month, year, hour, minute, second, milliseconds] = match.map(Number);
  return new Date(
    polishInstant(
      year! < 100 ? 2000 + year! : year!,
      month!,
      day!,
      hour,
      minute,
      second,
      Number.isNaN(milliseconds) ? 0 : milliseconds,
    ),
  );
}

/** The JSON object starting at `from`, found by matching braces outside strings. */
function jsonObjectAt(text: string, from: number): string | undefined {
  return text[from] === '{' ? jsonValueAt(text, from) : undefined;
}

/** The JSON object or array that starts at `from`, as text. */
function jsonValueAt(text: string, from: number): string | undefined {
  if (text[from] !== '{' && text[from] !== '[') return undefined;
  let depth = 0;
  let inString = false;
  for (let index = from; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === '\\') index++;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === '{' || char === '[') {
      depth++;
    } else if ((char === '}' || char === ']') && --depth === 0) {
      return text.slice(from, index + 1);
    }
  }
  return undefined;
}

/** A whole number from text such as "1.650" or ":306"; undefined if it has no digits. */
function toInt(text: string | null | undefined): number | undefined {
  const digits = text?.replace(/\D/g, '') ?? '';
  return digits === '' ? undefined : Number(digits);
}

function queryNumber(href: string | undefined, name: string): number | undefined {
  const value = new URLSearchParams(href?.split('?')[1] ?? '').get(name);
  return value !== null && /^\d+$/.test(value) ? Number(value) : undefined;
}

function unique(values: number[]): number[] {
  return [...new Set(values)];
}

function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
