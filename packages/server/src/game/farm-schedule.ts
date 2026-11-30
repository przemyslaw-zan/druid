// When the farming loop looks at the game next. Units at home go out at once, so the next
// moment worth a cycle is when troops come back, or when a village the plan knows will
// hold enough to be worth an attack from the units left at home; failing both, an hourly
// look keeps the picture fresh (recruited units, the user's own commands).
import type { Command, GameVillage } from '@druid/shared';

export const HEARTBEAT_MS = 60 * 60_000;
/** Never sooner than this after a cycle, whatever the plan says. */
export const MIN_GAP_MS = 60_000;
/** Troops back within this long after the first ones are waited for, for one cycle. */
export const BATCH_MS = 2 * 60_000;
/** A little after the troops are back, so the game lists them at home. */
export const RETURN_MARGIN_MS = 5_000;
/** How finely the plan is looked at ahead for the next village worth an attack. */
export const LOOKAHEAD_STEP_MS = 5 * 60_000;

export interface Wake {
  at: Date;
  reason: 'return' | 'lootable' | 'heartbeat';
  /** The village the troops come back from, or the one worth an attack then. */
  village?: GameVillage;
}

/** Troops coming home: when, and from where. */
export interface Homecoming {
  at: number;
  village: GameVillage;
}

/**
 * The next cycle: when troops come back (together with any that follow within a couple of
 * minutes), or sooner if the plan would make an attack from the units left at home before
 * then, or an hour from now at the latest.
 */
export function nextWake({
  now,
  homecomings,
  attackAt,
}: {
  now: number;
  homecomings: readonly Homecoming[];
  /** The village the plan would attack at that moment with the units left at home, if any. */
  attackAt: (at: number) => GameVillage | undefined;
}): Wake {
  const upcoming = homecomings.filter((home) => home.at > now).sort((a, b) => a.at - b.at);
  const first = upcoming[0];
  let wake: Wake = { at: new Date(now + HEARTBEAT_MS), reason: 'heartbeat' };
  let horizon = now + HEARTBEAT_MS;
  if (first && first.at + RETURN_MARGIN_MS < horizon) {
    const together = upcoming.filter((home) => home.at <= first.at + BATCH_MS);
    const last = together[together.length - 1] ?? first;
    wake = { at: new Date(last.at + RETURN_MARGIN_MS), reason: 'return', village: first.village };
    horizon = first.at;
  }
  for (let at = now + LOOKAHEAD_STEP_MS; at < horizon; at += LOOKAHEAD_STEP_MS) {
    const village = attackAt(at);
    if (village) {
      wake = { at: new Date(at), reason: 'lootable', village };
      break;
    }
  }
  return wake.at.getTime() < now + MIN_GAP_MS ? { ...wake, at: new Date(now + MIN_GAP_MS) } : wake;
}

/** When the village's troop movements bring units home: attacks come back, returns arrive. */
export function homecomingsOf(commands: readonly Command[]): Homecoming[] {
  return commands.flatMap((command) => {
    if (command.type === 'return') {
      return [{ at: Date.parse(command.arrivesAt), village: command.target }];
    }
    if (command.type === 'attack' && command.returnsAt !== null) {
      return [{ at: Date.parse(command.returnsAt), village: command.target }];
    }
    return [];
  });
}
