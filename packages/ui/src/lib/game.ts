import {
  GAME_UNIT_ORDER,
  RESOURCES,
  type Account,
  type Command,
  type Resources,
  type Translator,
  type UnitCounts,
  type World,
  type WorldConfig,
} from '@druid/shared';

export { unitList, unitName } from '@druid/shared';

type T = Translator['t'];

/** The worlds the accounts play, each once, in the order they come. */
export function worldsOf(accounts: readonly Account[]): World[] {
  const worlds = new Map<string, World>();
  for (const world of accounts.flatMap((account) => account.worlds)) {
    if (!worlds.has(world.id)) worlds.set(world.id, world);
  }
  return [...worlds.values()];
}

/** The world's units in the game's order, without the militia, which never leaves home. */
export function unitOrder(config: WorldConfig | null): string[] {
  return (config ? config.units.map((unit) => unit.id) : GAME_UNIT_ORDER).filter(
    (id) => id !== 'militia',
  );
}

/** "Drewno 2 · Glina 13 · Żelazo 2" */
export function resourceList(resources: Resources, t: T): string {
  return RESOURCES.map((resource) =>
    t('game.amount', { name: t(`resources.${resource}`), count: resources[resource] }),
  ).join(' · ');
}

/** Everything out of a village on its troop movements. */
export function unitsAway(commands: readonly Command[], villageId: number): UnitCounts {
  const away: UnitCounts = {};
  for (const command of commands) {
    if (command.villageId !== villageId) continue;
    for (const [unit, count] of Object.entries(command.units)) {
      away[unit] = (away[unit] ?? 0) + count;
    }
  }
  return away;
}

/** "Atak na Wioska barbarzyńska (480|541)", "Powrót z …" */
export function commandText(command: Command, t: T): string {
  const village = villageText(command.target, t);
  if (command.type === 'attack') return t('game.attack', { village });
  if (command.type === 'return') return t('game.return', { village });
  if (command.type === 'support') return t('game.support', { village });
  return t('game.otherCommand', { type: command.type, village });
}

/** "Wioska barbarzyńska (480|541)" */
export function villageText({ name, x, y }: { name: string; x: number; y: number }, t: T): string {
  return `${name} (${t('map.coordinatesText', { x: String(x), y: String(y) })})`;
}

/** "40 min", "1 h 12 min" */
export function durationText(hours: number, t: T): string {
  const minutes = Math.round(hours * 60);
  if (minutes < 60) return t('plan.minutes', { minutes });
  return t('plan.hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

/** "1:05:09", counted down the way the game does. */
export function countdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
