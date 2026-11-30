// How an attack on a village without defenders goes, as the game itself works it out: every
// number here was read from the game's pages or measured in its battle simulator
// (screen=place&mode=sim, pl236, November 2026). See battle.test.ts.
import {
  carryCapacity,
  populationOf,
  SCOUT,
  type UnitCounts,
  type UnitGroup,
  type WorldConfig,
} from '@druid/shared';

/**
 * What a village without troops defends with, by wall level: its "obrona gruntowa". The
 * game's wall page shows 97 for level 1 and 194 for level 2; the simulator gave the rest.
 * The night bonus doubles troops, not this. Higher walls aren't known, so such villages
 * are left alone.
 */
export const WALL_DEFENCE: readonly number[] = [20, 97, 194, 272, 340, 402];

/** The worst luck an attack can have; the game's range is −25% to +25%. */
export const WORST_LUCK = -0.25;

/** The defence of a village with this wall; undefined above the walls Druid knows. */
export function wallDefence(wall: number): number | undefined {
  return WALL_DEFENCE[wall];
}

/**
 * The share of their strength troops fight with: all of it with faith, half without, as
 * troops from a village outside every church's range do. Right before sending, the game's
 * own figure (its "Siła w walce jako agresor" times the morale) is checked as well.
 */
export function fightingShare(faith: boolean): number {
  return faith ? 1 : 0.5;
}

/** An attack's strength at the worst luck, fighting with `share` of it; scouts don't fight. */
export function attackStrength(units: UnitCounts, config: WorldConfig, share: number): number {
  let strength = 0;
  for (const [unit, count] of Object.entries(units)) {
    if (unit !== SCOUT) strength += count * attackOf(unit, config);
  }
  return strength * (1 + WORST_LUCK) * share;
}

/**
 * What the attack loses: when it wins, each kind of unit loses
 * round(count × (defence ÷ strength)^1.5); when it doesn't, every fighting unit.
 */
export function lossesAgainst(
  units: UnitCounts,
  defence: number,
  config: WorldConfig,
  share: number,
): UnitCounts {
  const fighting = Object.entries(units).filter(([unit, count]) => unit !== SCOUT && count > 0);
  const strength = attackStrength(units, config, share);
  if (strength <= defence) return Object.fromEntries(fighting);
  const ratio = (defence / strength) ** 1.5;
  return Object.fromEntries(
    fighting
      .map(([unit, count]) => [unit, Math.round(count * ratio)] as const)
      .filter(([, lost]) => lost > 0),
  );
}

export function winsWithoutLosses(
  units: UnitCounts,
  defence: number,
  config: WorldConfig,
  share: number,
): boolean {
  const strength = attackStrength(units, config, share);
  if (strength <= defence) return false;
  const ratio = (defence / strength) ** 1.5;
  // Losses are rounded to whole units, so less than half a unit is none.
  return Object.entries(units).every(([unit, count]) => unit === SCOUT || count * ratio < 0.5);
}

/**
 * The order units are added in to make an attack safe: the strongest first, though light
 * cavalry comes before heavy, which would slow the whole attack down.
 */
const STRENGTHENING: Record<UnitGroup, readonly string[]> = {
  slow: ['axe', 'sword', 'archer', 'spear'],
  fast: ['light', 'knight', 'marcher', 'heavy'],
};

/**
 * Makes an attack strong enough to win without losses at the worst luck, adding the group's
 * units from what the pool has, then leaving out any that neither the loot (`need`), the
 * win nor the population it must keep (`population`, for a relic) requires. Undefined when
 * the pool can't make it safe.
 */
export function makeSafe(
  units: UnitCounts,
  pool: UnitCounts,
  group: UnitGroup,
  need: number,
  defence: number,
  config: WorldConfig,
  share: number,
  population = 0,
): UnitCounts | undefined {
  const attack = { ...units };
  while (!winsWithoutLosses(attack, defence, config, share)) {
    const next = STRENGTHENING[group].find(
      (unit) => (pool[unit] ?? 0) > (attack[unit] ?? 0) && attackOf(unit, config) > 0,
    );
    if (!next) return undefined;
    attack[next] = (attack[next] ?? 0) + 1;
  }
  // The weakest go first; each stays when the loot or the win still needs it.
  for (const unit of [...STRENGTHENING[group]].reverse()) {
    while ((attack[unit] ?? 0) > 0) {
      const fewer = { ...attack, [unit]: (attack[unit] ?? 0) - 1 };
      if (
        carryCapacity(fewer, config) < need ||
        populationOf(fewer, config) < population ||
        !winsWithoutLosses(fewer, defence, config, share)
      ) {
        break;
      }
      attack[unit] = fewer[unit] ?? 0;
    }
    if (attack[unit] === 0) delete attack[unit];
  }
  return attack;
}

function attackOf(unit: string, config: WorldConfig): number {
  return config.units.find((info) => info.id === unit)?.attack ?? 0;
}
