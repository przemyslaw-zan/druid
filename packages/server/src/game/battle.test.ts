import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { UnitCounts } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import {
  attackStrength,
  fightingShare,
  lossesAgainst,
  makeSafe,
  WALL_DEFENCE,
  wallDefence,
  winsWithoutLosses,
} from './battle';
import { parseWorldConfig } from './world-config';

// pl236's own unit values (interface.php), and the outcomes its battle simulator gave for
// attacks on villages without troops at the worst luck, −25% (November 2026).
const FIXTURES = path.join(import.meta.dirname, '../../test/fixtures/game');
const CONFIG = parseWorldConfig(
  readFileSync(path.join(FIXTURES, 'get_config.xml'), 'utf8'),
  readFileSync(path.join(FIXTURES, 'get_unit_info.xml'), 'utf8'),
);

const lost = (units: UnitCounts, wall: number, share = 1) =>
  lossesAgainst(units, wallDefence(wall)!, CONFIG, share);

describe('the defence of a village without troops', () => {
  it('is what the game’s wall page and simulator give for each wall level', () => {
    // The wall page: "Obrona gruntowa" 97 at level 1, 194 at level 2.
    expect(WALL_DEFENCE).toEqual([20, 97, 194, 272, 340, 402]);
    expect(wallDefence(6)).toBeUndefined();
  });
});

describe('an attack’s strength', () => {
  it('counts every unit’s attack at the worst luck, scouts not at all', () => {
    expect(attackStrength({ light: 1, spy: 1 }, CONFIG, 1)).toBe(97.5);
    expect(attackStrength({ spear: 10, sword: 5 }, CONFIG, 1)).toBe(168.75);
  });

  it('halves without faith', () => {
    expect(fightingShare(true)).toBe(1);
    expect(attackStrength({ light: 2 }, CONFIG, fightingShare(false))).toBe(97.5);
  });
});

describe('lossesAgainst, as the simulator gave them', () => {
  it('loses nothing with one lekki against no wall, and it with a wall', () => {
    expect(lost({ light: 1 }, 0)).toEqual({});
    expect(lost({ light: 1 }, 1)).toEqual({ light: 1 });
    expect(lost({ knight: 1 }, 1)).toEqual({ knight: 1 });
    expect(lost({ heavy: 1 }, 1)).toEqual({ heavy: 1 });
  });

  it('needs four lekkich for wall 1, more than eight for wall 2', () => {
    expect(lost({ light: 2 }, 1)).toEqual({ light: 1 });
    expect(lost({ light: 3 }, 1)).toEqual({ light: 1 });
    expect(lost({ light: 4 }, 1)).toEqual({});
    expect(lost({ light: 2 }, 2)).toEqual({ light: 2 });
    expect(lost({ light: 8 }, 2)).toEqual({ light: 1 });
    expect(lost({ light: 22 }, 3)).toEqual({ light: 1 });
  });

  it('loses pikinierzy until there are 76 of them, against no wall', () => {
    expect(lost({ spear: 1 }, 0)).toEqual({ spear: 1 });
    expect(lost({ spear: 10 }, 0)).toEqual({ spear: 1 });
    expect(lost({ spear: 75 }, 0)).toEqual({ spear: 1 });
    expect(lost({ spear: 76 }, 0)).toEqual({});
  });

  it('loses nothing with ten pikinierów and five mieczników, but six of them at wall 1', () => {
    expect(lost({ spear: 10, sword: 5 }, 0)).toEqual({});
    expect(lost({ spear: 10, sword: 5 }, 1)).toEqual({ spear: 4, sword: 2 });
  });

  it('loses more without faith', () => {
    expect(lost({ light: 1 }, 0, fightingShare(false))).toEqual({});
    expect(lost({ light: 2 }, 1, fightingShare(false))).toEqual({ light: 2 });
  });

  it('loses more at a lower morale, as the confirmation page may show for a player', () => {
    expect(lost({ light: 4 }, 1)).toEqual({});
    expect(lost({ light: 4 }, 1, 0.8)).toEqual({ light: 1 });
  });

  it('never loses the scout, which doesn’t fight', () => {
    expect(lost({ light: 1, spy: 1 }, 1)).toEqual({ light: 1 });
    expect(winsWithoutLosses({ light: 1, spy: 1 }, 20, CONFIG, 1)).toBe(true);
  });
});

describe('makeSafe', () => {
  const ARMY = { spear: 38, sword: 30, light: 14, knight: 1, spy: 5 };

  it('adds lekkich until wall 1 costs none', () => {
    expect(makeSafe({ light: 1 }, ARMY, 'fast', 80, wallDefence(1)!, CONFIG, 1)).toEqual({
      light: 4,
    });
  });

  it('adds miecznicy to a slow attack, then drops the units it no longer needs', () => {
    // Three pikinierzy carry the 60, but would die even against no wall. Three miecznicy
    // make it safe; then one of each can go again, and the rest still carry 80.
    expect(makeSafe({ spear: 3 }, ARMY, 'slow', 60, 20, CONFIG, 1)).toEqual({
      spear: 2,
      sword: 2,
    });
  });

  it('keeps what the loot needs', () => {
    expect(makeSafe({ light: 5 }, ARMY, 'fast', 400, 20, CONFIG, 1)).toEqual({ light: 5 });
  });

  it('keeps the population a relic needs while it drops units the loot doesn’t', () => {
    // One lekki carries the 80 and is safe against no wall; a relic needs 38 of population.
    expect(makeSafe({ light: 12 }, ARMY, 'fast', 80, 20, CONFIG, 1)).toEqual({ light: 1 });
    expect(makeSafe({ light: 12 }, ARMY, 'fast', 80, 20, CONFIG, 1, 38)).toEqual({ light: 10 });
  });

  it('gives up when the pool can’t make it safe', () => {
    expect(makeSafe({ light: 1 }, ARMY, 'fast', 80, wallDefence(2)!, CONFIG, 1)).toBeUndefined();
  });
});
