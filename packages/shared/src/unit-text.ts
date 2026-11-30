import type { UnitCounts } from './game';
import { isTranslationKey, type Translator } from './i18n';

type T = Translator['t'];

/** The game's order of units, for when the world's settings aren't known yet. */
export const GAME_UNIT_ORDER: readonly string[] = [
  'spear',
  'sword',
  'axe',
  'archer',
  'spy',
  'light',
  'marcher',
  'heavy',
  'ram',
  'catapult',
  'knight',
  'snob',
];

export function unitName(id: string, t: T): string {
  const key = `units.${id}`;
  return isTranslationKey(key) ? t(key) : id;
}

/** "Pikinier 10, Miecznik 5", in the game's order. */
export function unitList(units: UnitCounts, order: readonly string[], t: T): string {
  const ids = [...order, ...Object.keys(units).filter((id) => !order.includes(id))];
  return ids
    .filter((id) => (units[id] ?? 0) > 0)
    .map((id) => t('game.amount', { name: unitName(id, t), count: units[id] ?? 0 }))
    .join(', ');
}
