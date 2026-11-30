import { WorldConfigSchema, type WorldConfig } from '@druid/shared';
import { HTMLElement, parse } from 'node-html-parser';
import { polishInstant } from '../util/polish-time';

/**
 * A world's public settings (interface.php, no login needed): its speeds, whether it has
 * churches and relics, the points rule for attacks on players, and how fast each unit
 * moves, how much it carries, how strongly it attacks and how much of the farm it takes.
 * When the world started, which says how long the points rule holds, comes from its public
 * settings page.
 */
export async function fetchWorldConfig(
  worldUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<WorldConfig> {
  const [config, units, settings] = await Promise.all([
    download(new URL('/interface.php?func=get_config', worldUrl), fetchFn),
    download(new URL('/interface.php?func=get_unit_info', worldUrl), fetchFn),
    // Without it the points rule is taken to hold; everything else is known.
    download(new URL('/page/settings', worldUrl), fetchFn).catch(() => undefined),
  ]);
  return parseWorldConfig(config, units, settings);
}

/** Reads the XML of get_config and get_unit_info, and the world's settings page. */
export function parseWorldConfig(
  configXml: string,
  unitsXml: string,
  settingsHtml?: string,
): WorldConfig {
  const config = parse(configXml).querySelector('config');
  const units = parse(unitsXml).querySelector('config');
  const childOf = (parent: HTMLElement | null | undefined, name: string) =>
    parent ? elements(parent).find((element) => element.rawTagName === name) : undefined;
  const settingOf = (name: string) => Number(childOf(config, name)?.text);
  const game = childOf(config, 'game');
  const on = (name: string) => childOf(game, name)?.text.trim() === '1';
  // "Max stosunek ataku (atakujący:obrońca) 10:1 przez pierwsze 60 dni".
  const newbie = childOf(config, 'newbie');
  const ratio = Number(childOf(newbie, 'ratio')?.text);
  const ratioDays = Number(childOf(newbie, 'ratio_days')?.text);
  const start = settingsHtml === undefined ? undefined : worldStart(settingsHtml);
  return WorldConfigSchema.parse({
    speed: settingOf('speed'),
    unitSpeed: settingOf('unit_speed'),
    church: on('church'),
    // Relics of either kind the game has had.
    relics: on('relics') || on('relics_new'),
    fakeLimit: Number(childOf(game, 'fake_limit')?.text) || 0,
    attackRatio:
      ratio > 0 && ratioDays > 0
        ? {
            ratio,
            until: start
              ? new Date(
                  polishInstant(
                    start.year,
                    start.month,
                    start.day + ratioDays,
                    start.hour,
                    start.minute,
                  ),
                ).toISOString()
              : null,
          }
        : null,
    units: (units ? elements(units) : []).map((unit) => ({
      id: unit.rawTagName,
      speed: Number(unit.querySelector('speed')?.text),
      carry: Number(unit.querySelector('carry')?.text),
      attack: Number(unit.querySelector('attack')?.text),
      pop: Number(unit.querySelector('pop')?.text),
    })),
  });
}

/**
 * When the world started, as its public settings page (/page/settings) says: "Data
 * rozpoczęcia", in Polish time, e.g. "25.11.26 12:00".
 */
export function worldStart(
  settingsHtml: string,
): { year: number; month: number; day: number; hour: number; minute: number } | undefined {
  const cells = parse(settingsHtml).querySelectorAll('table.data-table td');
  const label = cells.findIndex((cell) => cell.text.trim() === 'Data rozpoczęcia');
  const shown = label === -1 ? undefined : cells[label + 1]?.text;
  const match = shown && /(\d{2})\.(\d{2})\.(\d{2})\s+(\d{1,2}):(\d{2})/.exec(shown);
  if (!match) return undefined;
  const [day, month, year, hour, minute] = match.slice(1).map(Number);
  return {
    year: 2000 + (year ?? 0),
    month: month ?? 1,
    day: day ?? 1,
    hour: hour ?? 0,
    minute: minute ?? 0,
  };
}

function elements(parent: HTMLElement): HTMLElement[] {
  return parent.childNodes.filter((node) => node instanceof HTMLElement);
}

async function download(url: URL, fetchFn: typeof fetch): Promise<string> {
  const response = await fetchFn(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url.pathname}${url.search}: HTTP ${response.status}`);
  return response.text();
}
