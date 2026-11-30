import type { MapVillage } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import {
  centreOf,
  continent,
  distance,
  loadWorld,
  niceTicks,
  ownerLabel,
  parseCoordinates,
  populatedExtent,
  squareAt,
  villageKind,
  villagesIn,
  visibleBounds,
} from './map';

const village = (playerId: number): MapVillage => ({
  id: 1,
  name: 'W',
  x: 484,
  y: 542,
  playerId,
  points: 100,
});

describe('villageKind', () => {
  it('tells the user’s villages from other players’ and barbarian ones', () => {
    const own = new Set([7]);

    expect(villageKind(village(7), own)).toBe('own');
    expect(villageKind(village(8), own)).toBe('players');
    expect(villageKind(village(0), own)).toBe('barbarian');
  });
});

describe('distance', () => {
  it('measures straight across the grid, as travel times do', () => {
    expect(distance({ x: 484, y: 542 }, { x: 483, y: 542 })).toBe(1);
    expect(distance({ x: 484, y: 542 }, { x: 487, y: 546 })).toBe(5);
  });
});

describe('continent', () => {
  it('numbers continents by the hundreds of y, then x', () => {
    expect(continent({ x: 484, y: 542 })).toBe(54);
    expect(continent({ x: 500, y: 499 })).toBe(45);
    expect(continent({ x: 99, y: 5 })).toBe(0);
  });
});

describe('parseCoordinates', () => {
  it.each(['484|542', ' (484|542) ', '484 542', '484,542'])('reads %j', (text) => {
    expect(parseCoordinates(text)).toEqual({ x: 484, y: 542 });
  });

  it.each(['', '484', '484|', 'abc|542', '4844|542'])('refuses %j', (text) => {
    expect(parseCoordinates(text)).toBeUndefined();
  });
});

describe('niceTicks', () => {
  it('counts up from 0 in round steps to just past the top value', () => {
    expect(niceTicks(50)).toEqual([0, 20, 40, 60]);
    expect(niceTicks(328)).toEqual([0, 100, 200, 300, 400]);
    expect(niceTicks(2000)).toEqual([0, 500, 1000, 1500, 2000]);
  });

  it('copes with a village that has no points', () => {
    expect(niceTicks(0)).toEqual([0]);
  });
});

describe('loadWorld', () => {
  const world = loadWorld({
    villages: [
      [377, 'Warschau', 484, 542, 7, 328],
      [4168, 'Wioska barbarzyńska', 483, 542, 0, 50],
      [900, 'Stare Miasto', 487, 546, 8, 416],
    ],
    players: [
      [7, 'Gracz_1', 9],
      [8, 'Sąsiad', 0],
    ],
    allies: [[9, 'DCh']],
  });
  const withTribe = (player: string, tribe: string) => `${player} [${tribe}]`;

  it('finds villages by square', () => {
    expect(world.byCell.get(484 * 1000 + 542)?.name).toBe('Warschau');
    expect(world.byCell.get(485 * 1000 + 542)).toBeUndefined();
  });

  it('names owners with their tribe, and barbarian villages as nobody’s', () => {
    const [home, barbarian, neighbour] = world.villages;

    expect(ownerLabel(home!, world, 'nikt', withTribe)).toBe('Gracz_1 [DCh]');
    expect(ownerLabel(neighbour!, world, 'nikt', withTribe)).toBe('Sąsiad');
    expect(ownerLabel(barbarian!, world, 'nikt', withTribe)).toBe('nikt');
  });

  it('picks the villages inside a rectangle, corners included', () => {
    expect(
      villagesIn(world.villages, { x0: 483, y0: 542, x1: 484, y1: 545 }).map((v) => v.id),
    ).toEqual([377, 4168]);
  });
});

describe('the view', () => {
  // 25.6 px squares with the middle of (484|542) in the middle of a 640 × 461 frame.
  const view = { x: 320 - 484.5 * 25.6, y: 230.5 - 542.5 * 25.6, k: 25.6 };

  it('knows which square is under a pixel', () => {
    expect(squareAt(view, 320, 230.5)).toEqual({ x: 484, y: 542 });
    expect(squareAt(view, 320 + 3 * 25.6, 230.5 + 4 * 25.6)).toEqual({ x: 487, y: 546 });
  });

  it('knows the square in the middle and the squares in view', () => {
    expect(centreOf(view, 640, 461)).toEqual({ x: 484, y: 542 });
    expect(visibleBounds(view, 640, 461)).toEqual({ x0: 472, y0: 533, x1: 497, y1: 551 });
  });
});

describe('populatedExtent', () => {
  it('covers the continents with villages and one empty continent around them', () => {
    // pl236: villages from (408|409) to (593|593), on K44, K45, K54 and K55.
    expect(
      populatedExtent([
        { x: 408, y: 409 },
        { x: 593, y: 593 },
      ]),
    ).toEqual({ x0: 300, y0: 300, x1: 700, y1: 700 });
  });

  it('stops at the edges of the world', () => {
    expect(populatedExtent([{ x: 12, y: 990 }])).toEqual({ x0: 0, y0: 800, x1: 200, y1: 1000 });
  });

  it('keeps the whole world while there are no villages to go by', () => {
    expect(populatedExtent([])).toEqual({ x0: 0, y0: 0, x1: 1000, y1: 1000 });
  });
});
