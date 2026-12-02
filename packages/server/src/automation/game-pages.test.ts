import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  botCheckOf,
  botCheckQuestShown,
  botCheckShown,
  parseChurchInfluence,
  parseCommand,
  parseConfirmation,
  parseGameTime,
  parseRallyPoint,
  parseGameIcons,
  parseReport,
  parseRelics,
  parseReportList,
  placeRefusal,
  readGameData,
} from './game-pages';

// Copies of the real pages of pl236 (November 2026), with the player's name and the page
// tokens replaced. See test/fixtures/game.
const FIXTURES = path.join(import.meta.dirname, '../../test/fixtures/game');
const page = (name: string) => readFileSync(path.join(FIXTURES, `${name}.html`), 'utf8');

const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
const barbarian = (id: number, x: number, y: number) => ({
  id,
  name: 'Wioska barbarzyńska',
  x,
  y,
});

function failure(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the reader to throw.');
}

const notRecognised = (page: string) => ({
  userMessage: { key: 'errors.pageNotRecognised', params: { page } },
});

describe('readGameData', () => {
  it('reads who and where the page is for', () => {
    expect(readGameData(page('rally-point'))).toEqual({
      world: 'pl236',
      screen: 'place',
      player: { id: 7, name: 'Gracz_1' },
      village: WARSCHAU,
      buildings: {},
      units: [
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
      ],
      // What its buildings and troops take of the farm: the farm page's "Wszystkie".
      population: 746,
      villagePoints: 533,
    });
  });

  it('reads the village’s building levels, such as its first church', () => {
    expect(readGameData(page('church'))?.buildings).toMatchObject({
      church: 0,
      church_f: 1,
      wall: 1,
    });
    // A page without them (the copies above were saved without) gives none.
    expect(readGameData(page('rally-point'))?.buildings).toEqual({});
  });

  it('finds nothing on a page outside the game', () => {
    expect(readGameData('<form id="login_form"><input id="user"></form>')).toBeUndefined();
  });

  it('copes with braces and quotes inside names', () => {
    const data = {
      world: 'pl1',
      screen: 'place',
      player: { id: 1, name: 'a}"b' },
      village: { id: 2, name: '{x}', x: 1, y: 2 },
      units: [],
    };
    const html = `<script>TribalWars.updateGameData(${JSON.stringify(data)});</script>`;

    expect(readGameData(html)).toMatchObject({
      player: { name: 'a}"b' },
      village: { name: '{x}' },
    });
  });
});

describe('parseRelics', () => {
  it('reads every relic in the treasury: its name, when the account got it, who found it', () => {
    const relics = parseRelics(page('relic-system'));

    expect(relics).toHaveLength(6);
    // The game shows Polish time: a lekki's find on 30 November 2026 at 09:35:33.
    expect(relics).toContainEqual({
      id: 19057,
      name: 'Tandetna włócznia',
      acquiredAt: '2026-11-30T08:35:33.000Z',
      discoveredBy: 7,
      waiting: false,
    });
  });

  it('says so when the page has no relic list', () => {
    expect(failure(() => parseRelics(page('rally-point')))).toMatchObject(
      notRecognised('relic_system'),
    );
  });
});

describe('botCheckShown', () => {
  it('sees nothing on ordinary pages', () => {
    for (const name of ['rally-point', 'command-attack', 'reports-page-1', 'report-scouted']) {
      expect(botCheckShown(page(name)), name).toBe(false);
    }
  });

  it('sees the check as the server renders it on a full page', () => {
    expect(botCheckShown('<div id="bot_check"><div class="captcha"></div></div>')).toBe(true);
  });

  it('sees what the game’s script adds when it blocks: a row over the page, the dialog', () => {
    expect(botCheckShown('<table><tr><td class="bot-protection-row"></td></tr></table>')).toBe(
      true,
    );
    expect(botCheckShown('<div id="popup_box_bot_protection"></div>')).toBe(true);
    expect(botCheckShown('<h2>Ochrona botowa</h2>')).toBe(true);
  });

  it('tells the game blocking from asking as a quest, in its data or scripts', () => {
    expect(botCheckOf('<script>var x = {"bot_protect":"forced"};</script>')).toBe('blocking');
    expect(botCheckOf('<script>BotProtect.show("forced");</script>')).toBe('blocking');
    expect(botCheckOf('<script>BotProtect.show("pending");</script>')).toBe('quest');
  });

  // As the game showed them on 2026-11-30: the body's mark, hCaptcha loading either way,
  // and the box, or the quest, drawn by its script later.
  const markedPage = (state: string) => `<html><head>
    <script src="https://hcaptcha.com/1/api.js?onload=botProtectLoaded&amp;render=explicit&amp;custom=true"></script>
    </head><body id="ds_body" class="desktop" data-bot-protect="${state}">
    <td id="content_value"><h2>Potwierdzenie ataku na Wioska barbarzyńska</h2></td></body></html>`;

  it('sees the check that blocks the game from the body’s mark alone', () => {
    expect(botCheckOf(markedPage('forced'))).toBe('blocking');
    expect(botCheckOf(markedPage('throttled'))).toBe('blocking');
    expect(botCheckShown(markedPage('forced'))).toBe(true);
  });

  it('sees the check the game asks for as a quest, while the page itself is as usual', () => {
    // The attack's confirmation page, with the check pending, and then its quest added.
    expect(botCheckOf(markedPage('pending'))).toBe('quest');
    expect(botCheckShown(markedPage('pending'))).toBe(true);
    expect(botCheckQuestShown(markedPage('pending'))).toBe(false);
    const quest = '<div class="questlog"><div class="quest" id="botprotection_quest"></div></div>';
    expect(botCheckOf(quest)).toBe('quest');
    expect(botCheckQuestShown(quest)).toBe(true);
    // hCaptcha loading tells nothing by itself.
    expect(botCheckOf(markedPage('pending').replace(' data-bot-protect="pending"', ''))).toBeNull();
  });
});

describe('parseChurchInfluence', () => {
  it('lists the account’s villages under the church’s influence', () => {
    // "Twoje wioski pod wpływem tego kościoła": Warschau, in its first church's range of 6.
    expect(parseChurchInfluence(page('church'))).toEqual([377]);
  });

  it('refuses a page that isn’t a church', () => {
    expect(failure(() => parseChurchInfluence(page('rally-point')))).toMatchObject(
      notRecognised('church'),
    );
  });
});

describe('parseGameIcons', () => {
  it('finds where the game serves each unit’s icon, and the sprite with the resources', () => {
    const icons = parseGameIcons(page('rally-point'));

    expect(icons.spear).toBe(
      'https://dspl.innogamescdn.com/asset/063e928d/graphic/unit/unit_spear.webp',
    );
    // Where its stylesheet draws the header bar's icons from: ".icon.header".
    expect(icons.header).toBe(
      'https://dspl.innogamescdn.com/asset/063e928d/graphic/icons/header.webp',
    );
    expect(Object.keys(icons).sort()).toEqual([
      'axe',
      'catapult',
      'header',
      'heavy',
      'knight',
      'light',
      'ram',
      'snob',
      'spear',
      'spy',
      'sword',
    ]);
    expect(parseGameIcons('<p>Brak</p>')).toEqual({});
  });
});

describe('parseRallyPoint', () => {
  it('reads the units at home and the village’s troop movements', () => {
    expect(parseRallyPoint(page('rally-point'))).toEqual({
      home: { spear: 28, sword: 25, spy: 4, light: 13, knight: 1 },
      commands: [
        {
          id: 1047522325,
          type: 'attack',
          label: 'Atak na Wioska barbarzyńska (480|541) K54',
          // "dzisiaj o 16:27:07:472", Polish time.
          arrivesAt: new Date('2026-11-27T15:27:07.472Z'),
        },
      ],
    });
  });

  it('refuses a page that isn’t the rally point', () => {
    expect(failure(() => parseRallyPoint(page('report-scouted')))).toMatchObject(
      notRecognised('place'),
    );
  });
});

describe('the confirmation page', () => {
  it('shows the target and its owner, the trip, the morale and the strength', () => {
    expect(parseConfirmation(page('confirm-attack'))).toEqual({
      target: { village: barbarian(856, 481, 540), playerId: 0 },
      // "Trwanie: 0:32:27": one zwiadowca, 9 minutes a square for 3.6 squares.
      durationSeconds: 1947,
      morale: 100,
      // "Leży w zasięgu wpływu twojego kościoła".
      strength: 100,
      units: { spy: 1 },
    });
  });

  it('is told apart from the rally point it comes from', () => {
    expect(failure(() => parseConfirmation(page('rally-point')))).toMatchObject(
      notRecognised('place&try=confirm'),
    );
  });
});

describe('placeRefusal', () => {
  it('reads why the game refused a command', () => {
    expect(placeRefusal(page('place-refused'))).toBe('Nie masz wystarczającej liczby jednostek');
  });

  it('finds nothing on a rally point that refused nothing', () => {
    expect(placeRefusal(page('rally-point'))).toBeUndefined();
    expect(placeRefusal(page('confirm-attack'))).toBeUndefined();
  });
});

describe('parseCommand', () => {
  it('reads a troop movement: where from and to, when, and which units', () => {
    expect(parseCommand(page('command-attack'))).toEqual({
      origin: { village: WARSCHAU, playerId: 7 },
      destination: { village: barbarian(4762, 480, 541), playerId: 0 },
      departedAt: new Date('2026-11-27T13:56:25.000Z'),
      arrivesAt: new Date('2026-11-27T15:27:07.472Z'),
      // "Przewidywany powrót: 27.11.26 17:57:49"
      returnsAt: new Date('2026-11-27T16:57:49.000Z'),
      units: { spear: 10, sword: 5, spy: 1 },
    });
  });

  it('reads troops on their way back, which keep the attack’s direction and carry its loot', () => {
    expect(parseCommand(page('command-return'))).toEqual({
      origin: { village: WARSCHAU, playerId: 7 },
      destination: { village: barbarian(204, 483, 542), playerId: 0 },
      departedAt: new Date('2026-11-27T15:19:38.000Z'),
      arrivesAt: new Date('2026-11-27T15:29:38.000Z'),
      returnsAt: null,
      units: { spy: 1, light: 5 },
    });
  });

  it('refuses a page that isn’t a troop movement', () => {
    expect(failure(() => parseCommand(page('rally-point')))).toMatchObject(
      notRecognised('info_command'),
    );
  });
});

describe('parseReportList', () => {
  it('reads the reports of a page, newest first, with the other pages and folders', () => {
    expect(parseReportList(page('reports-page-1'))).toEqual({
      ids: [
        286494, 285695, 282365, 245483, 244098, 215790, 212964, 211573, 208114, 208067, 199128,
        198639,
      ],
      pages: [12, 24],
      folder: 0,
      folders: [0, 4800],
    });
  });

  it('reads the later pages of a folder, which link back to the first', () => {
    expect(parseReportList(page('reports-page-3'))).toMatchObject({
      ids: [128402, 127907, 125499, 111296, 85126, 84829, 82432, 82291, 81583],
      pages: [0, 12],
    });
  });

  it('reads another folder, here the one the Farm Assistant files its reports in', () => {
    expect(parseReportList(page('reports-farm-assistant'))).toEqual({
      ids: [161000, 142605, 136363],
      pages: [],
      folder: 4800,
      folders: [4800, 0],
    });
  });
});

describe('parseReport', () => {
  it('reads an attack without a scout: the loot, but nothing about what is left', () => {
    expect(parseReport(page('report-no-scout'), 286494)).toEqual({
      id: 286494,
      at: '2026-11-27T13:46:09.035Z',
      from: WARSCHAU,
      target: barbarian(602, 482, 541),
      targetPlayerId: 0,
      sent: { spear: 18, sword: 20, light: 10, knight: 1 },
      lost: {},
      defender: { units: {}, lost: {} },
      loot: { resources: { wood: 4, stone: 24, iron: 24 }, carried: 52, capacity: 1650 },
      // Without a scout, the resources left and the buildings stay unknown.
      spy: null,
    });
  });

  it('reads what a scout saw: nothing left, the buildings, no units away', () => {
    expect(parseReport(page('report-scouted'), 285695)).toEqual({
      id: 285695,
      at: '2026-11-27T13:40:27.306Z',
      from: WARSCHAU,
      target: barbarian(1294, 484, 544),
      targetPlayerId: 0,
      sent: { spear: 10, sword: 5, spy: 1 },
      lost: {},
      defender: { units: {}, lost: {} },
      loot: { resources: { wood: 94, stone: 94, iron: 14 }, carried: 202, capacity: 325 },
      spy: {
        // "Wyszpiegowane surowce: nie ma"
        resources: { wood: 0, stone: 0, iron: 0 },
        // No huta żelaza: buildings at level 0 aren't listed.
        buildings: { main: 1, place: 1, wood: 1, stone: 1, farm: 1, storage: 3, hide: 1 },
        unitsAway: {},
      },
    });
  });

  it('reads a scouting-only attack: no loot, and the resources left', () => {
    expect(parseReport(page('report-scouting-only'), 244098)).toMatchObject({
      target: barbarian(856, 481, 540),
      sent: { spy: 1 },
      loot: null,
      spy: {
        resources: { wood: 2, stone: 13, iron: 2 },
        buildings: { main: 3, place: 1, stone: 1, farm: 1, storage: 1, hide: 1 },
      },
    });
  });

  it('reads a full haul, which says nothing about what is left either', () => {
    expect(parseReport(page('report-full-haul'), 161000)).toMatchObject({
      sent: { spear: 10, sword: 5 },
      loot: { resources: { wood: 74, stone: 190, iron: 61 }, carried: 325, capacity: 325 },
      spy: null,
    });
  });

  it('reads the units of every kind that went', () => {
    expect(parseReport(page('report-scouted-knight'), 245483)).toMatchObject({
      sent: { spear: 38, sword: 20, spy: 1, light: 5, knight: 1 },
      loot: { carried: 661, capacity: 1750 },
    });
  });

  it('refuses a page that isn’t a report', () => {
    expect(failure(() => parseReport(page('rally-point'), 1))).toMatchObject(
      notRecognised('report'),
    );
  });
});

describe('parseGameTime', () => {
  it('reads Polish winter time, an hour ahead of UTC', () => {
    expect(parseGameTime('27.11.26 16:27:07')).toEqual(new Date('2026-11-27T15:27:07.000Z'));
  });

  it('reads Polish summer time, two hours ahead, with milliseconds', () => {
    expect(parseGameTime('15.07.26 12:00:00:250')).toEqual(new Date('2026-07-15T10:00:00.250Z'));
  });

  it('gives one of the two instants in the hour the clocks go back', () => {
    const time = parseGameTime('25.10.26 02:30:00')?.toISOString();

    expect(['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z']).toContain(time);
  });

  it('finds no time in other text', () => {
    expect(parseGameTime('dzisiaj')).toBeUndefined();
  });
});
