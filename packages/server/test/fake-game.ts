// A stand-in for the game itself (game.php on a world's server), built from the real pages'
// markup (November 2026; copies in fixtures/game) with only what Druid uses: the rally
// point and sending an attack from it (its confirmation page included), troop movements,
// report folders and reports, and the game's bot check. When the real pages change, update
// this together with src/automation/game-pages.ts.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { html, raw } from 'hono/html';

export interface FakeVillage {
  id: number;
  name: string;
  x: number;
  y: number;
}

/** A village an attack can go to, with its owner (0 for a barbarian village). */
export interface FakeTarget extends FakeVillage {
  playerId: number;
}

export interface FakeCommand {
  id: number;
  type: 'attack' | 'return';
  /** The other end: the village attacked, or the one the troops are coming back from. */
  target: FakeVillage;
  departedAt: Date;
  arrivesAt: Date;
  units: Record<string, number>;
}

export interface FakeReport {
  id: number;
  /** The folder it is filed in; 0 is "Nowe Raporty". */
  folder?: number;
  at: Date;
  target: FakeVillage;
  sent: Record<string, number>;
  lost?: Record<string, number>;
  /** Left out for a scouting-only attack. */
  loot?: { wood: number; stone: number; iron: number; capacity: number };
  /** Left out when no scout went; `resources: null` is "nie ma". */
  spy?: {
    resources: { wood: number; stone: number; iron: number } | null;
    buildings: Record<string, number>;
  };
}

/** A relic in the treasury: when it was got, in Polish time ("2026-11-30 09:35:33"). */
export interface FakeRelic {
  id: number;
  acquiredAt: string;
  discoveredBy: number;
}

export interface FakeGame {
  playerId: number;
  village: FakeVillage;
  /** What the village's buildings and troops take of the farm; left out of the pages if unset. */
  population?: number;
  /** The village's points; left out of the pages if unset. */
  points?: number;
  /** The treasury (screen=relic_system); the world has no such page if unset. */
  relics?: FakeRelic[];
  home: Record<string, number>;
  commands: FakeCommand[];
  reports: FakeReport[];
  /**
   * Shows the game's bot check on every game page while set, as the real game does: true
   * blocks the game ("forced": the body marked, hCaptcha loading, none of the page's own
   * content); "pending" asks for it as a quest (the body marked, hCaptcha loading, the page
   * as usual, and the quest in the quest list, as the game's script adds it).
   */
  botCheck?: boolean | 'pending';
  /** A first church in the village, and the villages under its influence. */
  church?: { villages: number[] };
  /** The world's villages an attack can go to; FAKE_TARGETS when left out. */
  targets?: FakeTarget[];
  /** Every attack sent from the rally point, as the game made it. */
  sent?: FakeCommand[];
  /** Called as each attack is sent, before the game answers. */
  onSent?: (command: FakeCommand) => void;
}

/** The barbarian village of the fake map (fake-plemiona.ts), next to the player's. */
export const FAKE_TARGETS: FakeTarget[] = [
  { id: 4168, name: 'Wioska barbarzyńska', x: 483, y: 542, playerId: 0 },
];

/** Minutes a square, as on pl236 (fixtures/game/get_unit_info.xml). */
const SPEEDS: Record<string, number> = {
  spear: 18,
  sword: 22,
  axe: 18,
  spy: 9,
  light: 10,
  heavy: 11,
  ram: 30,
  catapult: 30,
  knight: 10,
  snob: 35,
};
let nextCommandId = 2_000_000_001;

export const FAKE_UNITS = [
  'spear',
  'sword',
  'axe',
  'spy',
  'light',
  'heavy',
  'ram',
  'catapult',
  'knight',
  'snob',
  'militia',
];
const ARMY = FAKE_UNITS.filter((unit) => unit !== 'militia');
const PER_PAGE = 12;
const FIXTURES = path.join(import.meta.dirname, 'fixtures', 'game');

/** The world's public settings page, as pl236 serves it. */
export function worldSettingsPage(): string {
  return readFileSync(path.join(FIXTURES, 'world-settings.html'), 'utf8');
}

/** The world's public settings, as pl236 serves them. */
export function interfacePage(func: string | undefined): string | undefined {
  if (func !== 'get_config' && func !== 'get_unit_info') return undefined;
  return readFileSync(path.join(FIXTURES, `${func}.xml`), 'utf8');
}

/** The game.php page for these parameters, or undefined where the real game has none. */
export function gamePage(game: FakeGame, player: string, query: URLSearchParams) {
  const screen = query.get('screen') ?? 'overview';
  const content = contentOf(game, player, screen, query);
  return content === undefined ? undefined : fullPage(game, player, screen, query, content);
}

/**
 * What the game answers to a form posted to game.php: the rally point's "Napad" leads to
 * the confirmation page, and its "Wyślij atak" sends the attack and goes back to the rally
 * point. A command the game refuses brings the rally point back with the reason.
 */
export function gameAction(
  game: FakeGame,
  player: string,
  query: URLSearchParams,
  form: Record<string, string>,
  now = new Date(),
): { page: ReturnType<typeof html> } | { redirect: string } | undefined {
  if ((query.get('screen') ?? '') !== 'place') return undefined;
  const units = Object.fromEntries(
    ARMY.map((unit) => [unit, Number(form[unit] || 0)] as const).filter(([, count]) => count > 0),
  );
  const target = (game.targets ?? FAKE_TARGETS).find(
    (village) => village.x === Number(form.x) && village.y === Number(form.y),
  );
  const refusal =
    Object.keys(units).length === 0
      ? 'Nie wybrano żadnych jednostek'
      : !target
        ? 'Nie ma wioski o tych współrzędnych'
        : ARMY.some((unit) => (units[unit] ?? 0) > (game.home[unit] ?? 0))
          ? 'Nie masz wystarczającej liczby jednostek'
          : undefined;
  const refused = () => {
    const place = new URLSearchParams({ screen: 'place' });
    return { page: fullPage(game, player, 'place', place, rallyPoint(game, place, refusal)) };
  };
  if (query.get('try') === 'confirm') {
    if (refusal || !target) return refused();
    return {
      page: fullPage(game, player, 'place', query, confirmationPage(game, target, units)),
    };
  }
  if (query.get('action') === 'command' && form.attack === 'true') {
    if (refusal || !target) return refused();
    const command: FakeCommand = {
      id: nextCommandId++,
      type: 'attack',
      target,
      departedAt: now,
      arrivesAt: new Date(now.getTime() + travelSeconds(game.village, target, units) * 1000),
      units,
    };
    for (const [unit, count] of Object.entries(units)) {
      game.home[unit] = (game.home[unit] ?? 0) - count;
    }
    game.commands.push(command);
    game.sent = [...(game.sent ?? []), command];
    game.onSent?.(command);
    return { redirect: `/game.php?village=${game.village.id}&screen=place` };
  }
  return undefined;
}

/** Whole seconds one way, at the pace of the slowest unit. */
function travelSeconds(from: FakeVillage, to: FakeVillage, units: Record<string, number>): number {
  const pace = Math.max(...Object.keys(units).map((unit) => SPEEDS[unit] ?? 0));
  return Math.round(Math.hypot(from.x - to.x, from.y - to.y) * pace * 60);
}

function fullPage(
  game: FakeGame,
  player: string,
  screen: string,
  query: URLSearchParams,
  content: ReturnType<typeof html>,
) {
  const data = {
    world: 'pl236',
    screen,
    mode: query.get('mode'),
    units: FAKE_UNITS,
    player: { id: game.playerId, name: player, villages: '1' },
    village: {
      ...game.village,
      coord: `${game.village.x}|${game.village.y}`,
      buildings: { church: '0', church_f: game.church ? '1' : '0', wall: '0' },
      ...(game.population !== undefined && {
        pop: game.population,
        pop_max: game.population + 100,
      }),
      ...(game.points !== undefined && { points: game.points }),
    },
  };
  return html`<!doctype html>
    <html lang="pl">
      <head>
        <meta charset="utf-8" />
        <title>Plemiona (testowa kopia gry)</title>
      </head>
      ${
        game.botCheck
          ? raw(
              '<script src="https://hcaptcha.com/1/api.js?onload=botProtectLoaded&amp;render=explicit&amp;custom=true"></script>',
            )
          : ''
      }
      <body
        ${game.botCheck ? raw(`data-bot-protect="${game.botCheck === 'pending' ? 'pending' : 'forced'}"`) : ''}
      >
        <script>
          TribalWars.updateGameData(${raw(JSON.stringify(data).replaceAll('<', '\\u003c'))});
        </script>
        ${
          game.botCheck === 'pending'
            ? html`<div class="questlog">
                <div class="quest" id="botprotection_quest" title="Ochrona botowa">
                  <div class="quest_new">Nowe</div>
                </div>
              </div>`
            : ''
        }
        <table id="contentContainer">
          <tbody>
            <tr>
              <td id="content_value">${game.botCheck === true ? '' : content}</td>
            </tr>
          </tbody>
        </table>
      </body>
    </html>`;
}

function contentOf(game: FakeGame, player: string, screen: string, query: URLSearchParams) {
  if (screen === 'overview') return html`<h2>${game.village.name}</h2>`;
  if (screen === 'place') return rallyPoint(game, query);
  if (screen === 'church' || screen === 'church_f') return game.church && churchPage(game);
  if (screen === 'relic_system') return game.relics && relicSystemPage(game, game.relics);
  if (screen === 'info_command') {
    const command = game.commands.find((candidate) => String(candidate.id) === query.get('id'));
    return command && commandPage(game, player, command);
  }
  if (screen === 'report') {
    const view = query.get('view');
    if (view !== null) {
      const report = game.reports.find((candidate) => String(candidate.id) === view);
      return report && reportPage(game, player, report);
    }
    return reportList(
      game,
      player,
      Number(query.get('group_id') ?? 0),
      Number(query.get('from') ?? 0),
    );
  }
  return undefined;
}

/** The treasury, which builds its list of relics from the data it is given. */
function relicSystemPage(game: FakeGame, relics: readonly FakeRelic[]) {
  const list = relics.map((relic) => ({
    id: relic.id,
    name: 'Tandetna włócznia',
    type: 'shortspear',
    quality: 'shoddy',
    range: 2,
    discovered_by_id: relic.discoveredBy,
    discovered_by_name: 'Gracz_1',
    equipped_at: null,
    village_id: null,
    inactive_until: null,
    acquired_at: relic.acquiredAt,
  }));
  return html`<p>Tutaj możesz przeglądać swoje relikty i przypisywać je do własnych wiosek.</p>
    <div id="relic_inventory"></div>
    <script>
      RelicSystem.removal_cooldown = 86400 * 1000;
      RelicSystem.Inventory.init(
        ${raw(JSON.stringify(list))},
        ${game.village.id},
        false,
        100,
        '',
        false,
        false,
        true,
        [],
      );
    </script>`;
}

function churchPage(game: FakeGame) {
  return html`<h2>Pierwszy kościół (poziom 1)</h2>
    <p>Kościół pozwala żołnierzom należącym do wiosek w jego zasięgu walczyć z pełną mocą.</p>
    <h3>Twoje wioski pod wpływem tego kościoła:</h3>
    <table class="church_influence_table">
      <tbody>
        <tr>
          <th>
            Aktualnie
            <h1 class="float_right">Zasięg: <b>6</b> pól</h1>
          </th>
        </tr>
        <tr>
          <td>
            <div>
              ${(game.church?.villages ?? []).map(
                (id) =>
                  html`<a href="/game.php?screen=info_village&amp;id=${id}"
                    >${id === game.village.id ? villageText(game.village) : `Wioska ${id}`}</a
                  >`,
              )}
            </div>
          </td>
        </tr>
      </tbody>
    </table>`;
}

// The target of a link with target=<village id> comes filled in, as in the real game.
function rallyPoint(game: FakeGame, query: URLSearchParams, refusal?: string) {
  const commands = [...game.commands].sort((a, b) => a.arrivesAt.getTime() - b.arrivesAt.getTime());
  const target = (game.targets ?? FAKE_TARGETS).find(
    (village) => String(village.id) === query.get('target'),
  );
  return html`<h2>Plac (poziom 1)</h2>
    ${refusal ? html`<div class="error_box"><div class="content">${refusal}</div></div>` : ''}
    <form
      id="command-data-form"
      name="units"
      action="/game.php?village=${game.village.id}&amp;screen=place&amp;try=confirm"
      method="post"
    >
      <input type="hidden" name="0123456789abcdef012345" value="fedcba98765432" />
      <input type="hidden" name="source_village" value="${game.village.id}" />
      <table>
        <tbody>
          <tr>
            ${ARMY.map(
              (unit) =>
                html`<td class="nowrap">
                  <a href="#" class="unit_link" data-unit="${unit}"></a>
                  <input
                    id="unit_input_${unit}"
                    name="${unit}"
                    type="text"
                    value=""
                    class="unitsInput"
                    data-all-count="${game.home[unit] ?? 0}"
                  />
                  <a href="#" class="units-entry-all" data-unit="${unit}"
                    >(${game.home[unit] ?? 0})</a
                  >
                </td>`,
            )}
          </tr>
        </tbody>
      </table>
      <input type="text" name="x" id="inputx" value="${target?.x ?? ''}" style="display: none" />
      <input type="text" name="y" id="inputy" value="${target?.y ?? ''}" style="display: none" />
      <input type="radio" name="target_type" value="coord" checked />
      <input type="text" name="input" class="target-input-field" value="" placeholder="123|456" />
      <input id="target_attack" class="attack btn" name="attack" type="submit" value="Napad" />
      <input id="target_support" class="support btn" name="support" type="submit" value="Pomoc" />
    </form>
    ${
      commands.length > 0
        ? html`<div class="commands-container-outer">
            <h3>Ruchy wojska</h3>
            <div
              id="commands_outgoings"
              class="commands-container"
              data-type="outgoing"
              data-village="${game.village.id}"
            >
              <table class="vis">
                <tbody>
                  <tr>
                    <th>
                      Własne rozkazy
                      <span class="commands-command-count">(${commands.length})</span>
                    </th>
                    <th>Na miejscu</th>
                    <th>Dotrze za</th>
                  </tr>
                  ${commands.map(
                    (command) =>
                      html`<tr class="command-row">
                        <td>
                          <span class="quickedit-out" data-id="${command.id}">
                            <span class="quickedit-content">
                              <a
                                href="/game.php?screen=info_command&amp;id=${command.id}&amp;type=own"
                              >
                                <span class="icon-container">
                                  <span
                                    class="command_hover_details"
                                    data-command-id="${command.id}"
                                    data-command-type="${command.type}"
                                  ></span>
                                </span>
                                <span class="quickedit-label">${commandLabel(command)}</span>
                              </a>
                            </span>
                          </span>
                        </td>
                        <td>
                          dzisiaj o ${clock(command.arrivesAt)}:<span class="grey small"
                            >${milliseconds(command.arrivesAt)}</span
                          >
                        </td>
                        <td>
                          <span
                            class=""
                            data-endtime="${Math.floor(command.arrivesAt.getTime() / 1000)}"
                            >0:10:00</span
                          >
                        </td>
                      </tr>`,
                  )}
                </tbody>
              </table>
            </div>
          </div>`
        : ''
    }`;
}

/** As the real page (fixtures/game/confirm-attack.html) shows an attack before it is sent. */
function confirmationPage(game: FakeGame, target: FakeTarget, units: Record<string, number>) {
  const duration = travelSeconds(game.village, target, units);
  const faith = !game.church || game.church.villages.includes(game.village.id);
  return html`<div id="command-confirm">
    <form
      id="command-data-form"
      action="/game.php?village=${game.village.id}&amp;screen=place&amp;action=command"
      method="post"
    >
      <h2>Potwierdzenie ataku na ${target.name}</h2>
      <input type="hidden" name="attack" value="true" />
      <input type="hidden" name="ch" value="0123456789abcdef:fedcba9876543210" />
      <input type="hidden" name="x" value="${target.x}" />
      <input type="hidden" name="y" value="${target.y}" />
      <input type="hidden" name="source_village" value="${game.village.id}" />
      <input type="hidden" name="village" value="${game.village.id}" />
      <table class="vis">
        <tbody>
          <tr>
            <th colspan="2">Rozkaz</th>
          </tr>
          <tr>
            <td>Cel:</td>
            <td>${villageAnchor(target, target.playerId)}</td>
          </tr>
          <tr>
            <td>Trwanie:</td>
            <td>
              ${Math.floor(duration / 3600)}:${String(Math.floor(duration / 60) % 60).padStart(2, '0')}:${String(duration % 60).padStart(2, '0')}
            </td>
          </tr>
          <tr>
            <td>Przybycie:</td>
            <td id="date_arrival">
              <span class="relative_time" data-duration="${duration}">wkrótce</span>
            </td>
          </tr>
          <tr>
            <td>Morale:</td>
            <td><b>100%</b></td>
          </tr>
          <tr>
            <td colspan="2">Siła w walce jako agresor: ${faith ? 100 : 50}%</td>
          </tr>
        </tbody>
      </table>
      ${ARMY.map((unit) => html`<input type="hidden" name="${unit}" value="${units[unit] ?? 0}" />`)}
      <input
        id="troop_confirm_submit"
        class="troop_confirm_go btn btn-attack"
        name="submit_confirm"
        type="submit"
        value="Wyślij atak"
      />
      <input type="hidden" name="h" value="abcd1234" />
    </form>
  </div>`;
}

// Troops on their way back keep the attack's direction: from the player's village, to the
// village attacked.
function commandPage(game: FakeGame, player: string, command: FakeCommand) {
  return html`<h2>${command.type === 'return' ? 'Powrót z' : 'Atak na'} ${command.target.name}</h2>
    <table class="vis">
      <tbody>
        <tr>
          <td rowspan="2">Pochodzenie</td>
          <td>Gracz:</td>
          <td>${player}</td>
        </tr>
        <tr>
          <td>Wioska:</td>
          <td>${villageAnchor(game.village, game.playerId)}</td>
        </tr>
        <tr>
          <td rowspan="2">Cel</td>
          <td>Gracz:</td>
          <td>---</td>
        </tr>
        <tr>
          <td>Wioska:</td>
          <td>${villageAnchor(command.target, 0)}</td>
        </tr>
        <tr>
          <td colspan="2">Przybycie:</td>
          <td>
            ${gameTime(command.arrivesAt)}<span class="small grey"
              >:${milliseconds(command.arrivesAt)}</span
            >
          </td>
        </tr>
        ${
          command.type === 'attack'
            ? html`<tr>
                <td colspan="2">Przewidywany powrót:</td>
                <td>${gameTime(returnOf(command))}</td>
              </tr>`
            : ''
        }
        <tr>
          <td colspan="3" class="order-progress-cell">
            <div
              class="command-progress-bar"
              data-starttime="${seconds(command.departedAt)}"
              data-endtime="${seconds(command.arrivesAt)}"
            ></div>
          </td>
        </tr>
      </tbody>
    </table>
    <table class="vis">
      <tbody>
        <tr>
          ${unitCells(ARMY, command.units)}
        </tr>
      </tbody>
    </table>`;
}

function reportList(game: FakeGame, player: string, folder: number, from: number) {
  const reports = game.reports
    .filter((report) => (report.folder ?? 0) === folder)
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  const folders = [...new Set([0, ...game.reports.map((report) => report.folder ?? 0)])];
  const offsets = Array.from(
    { length: Math.ceil(reports.length / PER_PAGE) },
    (_, i) => i * PER_PAGE,
  );
  return html`<table class="vis">
      <tbody>
        <tr>
          <td colspan="4">
            ${folders.map((id) =>
              id === folder
                ? html`<strong>&gt;${folderName(id)}&lt;</strong>`
                : html`<a href="/game.php?screen=report&amp;mode=attack&amp;group_id=${id}"
                    >[${folderName(id)}]</a
                  >`,
            )}
          </td>
        </tr>
        <tr>
          <td colspan="4">
            ${offsets.map((offset, index) =>
              offset === from
                ? html`<strong>&gt;${index + 1}&lt;</strong>`
                : html`<a
                    class="paged-nav-item"
                    href="/game.php?screen=report&amp;mode=attack&amp;from=${offset}"
                    >[${index + 1}]</a
                  >`,
            )}
          </td>
        </tr>
      </tbody>
    </table>
    <form>
      <table id="report_list" class="vis">
        <tbody>
          <tr>
            <th><input name="all" type="checkbox" /></th>
            <th>Temat</th>
            <th>Otrzymane</th>
          </tr>
          ${reports.slice(from, from + PER_PAGE).map(
            (report) =>
              html`<tr class="report-${report.id}">
                <td><input name="id_${report.id}" type="checkbox" /></td>
                <td class="report-subject">
                  <span class="quickedit report-title" data-id="${report.id}">
                    <span class="quickedit-content">
                      <a
                        href="/game.php?screen=report&amp;mode=attack&amp;group_id=${folder}&amp;view=${report.id}"
                        class="report-link"
                        data-id="${report.id}"
                      >
                        <span class="quickedit-label"
                          >${player} (${villageText(game.village)} )
                          ${report.loot ? 'atakuje' : 'szpieguje'}
                          ${villageText(report.target)}</span
                        >
                      </a>
                    </span>
                  </span>
                </td>
                <td class="nowrap">
                  ${gameTime(report.at).slice(0, 6)} ${clock(report.at).slice(0, 5)}
                </td>
              </tr>`,
          )}
        </tbody>
      </table>
      <input type="hidden" value="${folder}" name="current_group_id" />
    </form>`;
}

function reportPage(game: FakeGame, player: string, report: FakeReport) {
  const lost = report.lost ?? {};
  const carried = report.loot ? report.loot.wood + report.loot.stone + report.loot.iron : 0;
  return html`<table class="vis">
    <tbody>
      <tr>
        <th>Temat</th>
        <th>${player} atakuje ${villageText(report.target)}</th>
      </tr>
      <tr>
        <td>Czas bitwy</td>
        <td>${gameTime(report.at)}<span class="small grey">:${milliseconds(report.at)}</span></td>
      </tr>
      <tr>
        <td colspan="2" class="report_ReportAttack">
          <h3>${player} wygrał</h3>
          <table id="attack_info_att">
            <tbody>
              <tr>
                <th>Agresor:</th>
                <th>
                  <a href="/game.php?screen=info_player&amp;id=${game.playerId}">${player}</a>
                </th>
              </tr>
              <tr>
                <td>Pochodzenie:</td>
                <td>${villageAnchor(game.village, game.playerId)}</td>
              </tr>
              <tr>
                <td colspan="2">${unitsTable('attack_info_att_units', ARMY, report.sent, lost)}</td>
              </tr>
            </tbody>
          </table>
          <table id="attack_info_def">
            <tbody>
              <tr>
                <th>Obrońca:</th>
                <th>---</th>
              </tr>
              <tr>
                <td>Cel:</td>
                <td>${villageAnchor(report.target, 0)}</td>
              </tr>
              <tr>
                <td colspan="2">${unitsTable('attack_info_def_units', FAKE_UNITS, {}, {})}</td>
              </tr>
            </tbody>
          </table>
          ${
            report.spy
              ? html`<h4>Szpiegostwo</h4>
                  <table id="attack_spy_resources">
                    <tbody>
                      <tr>
                        <th>Wyszpiegowane surowce:</th>
                        <td>
                          ${report.spy.resources ? resourceIcons(report.spy.resources) : 'nie ma'}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <input
                    type="hidden"
                    id="attack_spy_building_data"
                    value="${JSON.stringify(
                      Object.entries(report.spy.buildings).map(([id, level]) => ({
                        name: id,
                        id,
                        level: String(level),
                      })),
                    )}"
                  />
                  <table id="attack_spy_away">
                    <tbody>
                      <tr>
                        <th colspan="2">Jednostki poza wioską:</th>
                      </tr>
                      <tr>
                        <td colspan="2">
                          <table class="vis">
                            <tbody>
                              <tr>
                                ${unitCells(ARMY, {})}
                              </tr>
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    </tbody>
                  </table>`
              : ''
          }
          ${
            report.loot
              ? html`<table id="attack_results">
                  <tbody>
                    <tr>
                      <th>Łup:</th>
                      <td>${resourceIcons(report.loot)}</td>
                      <td>${gameNumber(carried)}/${gameNumber(report.loot.capacity)}</td>
                    </tr>
                  </tbody>
                </table>`
              : ''
          }
        </td>
      </tr>
    </tbody>
  </table>`;
}

function unitsTable(
  id: string,
  units: string[],
  count: Record<string, number>,
  lost: Record<string, number>,
) {
  return html`<table id="${id}" class="vis">
    <tbody>
      <tr class="center">
        <td></td>
        ${units.map((unit) => html`<td><a href="#" class="unit_link" data-unit="${unit}"></a></td>`)}
      </tr>
      <tr>
        <td>Ilość:</td>
        ${unitCells(units, count)}
      </tr>
      <tr>
        <td>Straty:</td>
        ${unitCells(units, lost)}
      </tr>
    </tbody>
  </table>`;
}

function unitCells(units: string[], counts: Record<string, number>) {
  return units.map((unit) => {
    const count = counts[unit] ?? 0;
    return html`<td
      class="unit-item unit-item-${unit}${count === 0 ? ' hidden' : ''}"
      data-unit-count="${count}"
    >
      ${count}
    </td>`;
  });
}

function resourceIcons(resources: { wood: number; stone: number; iron: number }) {
  return (['wood', 'stone', 'iron'] as const).map(
    (resource) =>
      html`<span class="nowrap"
        ><span class="icon header ${resource}"> </span>${gameNumber(resources[resource])}</span
      >`,
  );
}

function villageAnchor(village: FakeVillage, playerId: number) {
  return html`<span
    class="village_anchor contexted"
    data-player="${playerId}"
    data-id="${village.id}"
    ><a href="/game.php?screen=info_village&amp;id=${village.id}">${villageText(village)}</a
    ><a class="ctx" href="#"></a
  ></span>`;
}

function commandLabel(command: FakeCommand): string {
  return `${command.type === 'return' ? 'Powrót z' : 'Atak na'} ${villageText(command.target)}`;
}

function villageText({ name, x, y }: FakeVillage): string {
  return `${name} (${x}|${y}) K${Math.floor(y / 100)}${Math.floor(x / 100)}`;
}

function folderName(id: number): string {
  return id === 0 ? 'Nowe Raporty' : `Folder ${id}`;
}

/** An attack's troops come back after as long again as they took to get there. */
export function returnOf(command: FakeCommand): Date {
  return new Date(command.arrivesAt.getTime() * 2 - command.departedAt.getTime());
}

const POLISH = new Intl.DateTimeFormat('pl-PL', {
  timeZone: 'Europe/Warsaw',
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** "27.11.26 14:40:27", in Polish time like the game. */
function gameTime(date: Date): string {
  const part = (type: string) => POLISH.formatToParts(date).find((p) => p.type === type)?.value;
  return `${part('day')}.${part('month')}.${part('year')} ${part('hour')}:${part('minute')}:${part('second')}`;
}

function clock(date: Date): string {
  return gameTime(date).slice(9);
}

function milliseconds(date: Date): string {
  return String(date.getUTCMilliseconds()).padStart(3, '0');
}

function seconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

/** "1.650": the game groups thousands with dots. */
function gameNumber(value: number): string {
  return value.toLocaleString('de-DE');
}
