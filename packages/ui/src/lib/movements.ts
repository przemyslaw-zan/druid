import { SCOUT, type Command, type GameVillage, type WorldConfig } from '@druid/shared';
import type { Point, View } from './map';

/** The accounts' troop movements, and what their arrows' tooltips tell about them. */
export interface Troops {
  commands: readonly Command[];
  /** The accounts' villages by id: where each movement starts and ends. */
  villages: ReadonlyMap<number, GameVillage>;
  /** For the units' order and what they carry; null until the world's settings are read. */
  config: WorldConfig | null;
  /** What each attack Druid sent is expected to bring back, by command id. */
  expected: ReadonlyMap<number, number>;
}

export const NO_TROOPS: Troops = {
  commands: [],
  villages: new Map(),
  config: null,
  expected: new Map(),
};

/**
 * A troop movement as the map shows it: a dashed line between the account's village and
 * the other one, and an arrow where the troops are now, pointing the way they go.
 */
export interface MovementMark {
  command: Command;
  /** The account's village and the other end, in squares. */
  home: Point;
  away: Point;
  /** Where the troops are now, in squares (between two of them, mostly). */
  at: Point;
  /** Out to the other village, or back home. */
  heading: 'out' | 'back';
  /** When they get to where they are heading now. */
  arrivesAt: number;
}

/** Scouts alone, drawn in the blue of a scouting report; anything else is an attack. */
export type MovementKind = 'scout' | 'attack';

export const MOVEMENT_KINDS: readonly MovementKind[] = ['attack', 'scout'];

export function movementKind({ units }: Pick<Command, 'units'>): MovementKind {
  const sent = Object.keys(units).filter((id) => (units[id] ?? 0) > 0);
  return sent.length > 0 && sent.every((id) => id === SCOUT) ? 'scout' : 'attack';
}

/** How close to an arrow the pointer has to be to hover it, in pixels. */
export const ARROW_HIT_RADIUS = 12;

/**
 * The movements under way at `now`: attacks out to their target, then back home until
 * they return (as the game expects, or after as long again as the way there), and returns
 * on their way home. Movements of villages not given are left out.
 */
export function movementsAt(
  commands: readonly Command[],
  homes: ReadonlyMap<number, Point>,
  now: number,
): MovementMark[] {
  const marks: MovementMark[] = [];
  for (const command of commands) {
    const home = homes.get(command.villageId);
    if (!home) continue;
    const departed = Date.parse(command.departedAt);
    const arrives = Date.parse(command.arrivesAt);
    const at = (heading: MovementMark['heading'], from: number, to: number) =>
      marks.push(markOf(command, home, heading, progress(now, from, to), to));
    if (command.type === 'attack') {
      const returns = command.returnsAt ? Date.parse(command.returnsAt) : 2 * arrives - departed;
      if (now >= departed && now < arrives) at('out', departed, arrives);
      else if (now >= arrives && now < returns) at('back', arrives, returns);
    } else if (command.type === 'return' && now >= departed && now < arrives) {
      at('back', departed, arrives);
    }
  }
  return marks;
}

/** The arrow nearest to the pointer, if one is close enough to hover. */
export function movementNear(
  marks: readonly MovementMark[],
  view: View,
  px: number,
  py: number,
): MovementMark | undefined {
  let nearest: MovementMark | undefined;
  let best = ARROW_HIT_RADIUS;
  for (const mark of marks) {
    const { x, y } = onScreen(mark.at, view);
    const away = Math.hypot(x - px, y - py);
    if (away <= best) {
      best = away;
      nearest = mark;
    }
  }
  return nearest;
}

/** The middle of a square (or of a point between squares) on screen. */
export function onScreen(point: Point, view: View): Point {
  return { x: view.x + (point.x + 0.5) * view.k, y: view.y + (point.y + 0.5) * view.k };
}

/**
 * The corners of an arrow of `size` pixels centred on `at`, pointing along `towards`: its
 * tip first, then the two corners of its base.
 */
export function arrowPoints(at: Point, towards: Point, size: number): [Point, Point, Point] {
  const length = Math.hypot(towards.x, towards.y) || 1;
  const ux = towards.x / length;
  const uy = towards.y / length;
  const tip = { x: at.x + ux * size * 0.55, y: at.y + uy * size * 0.55 };
  const base = { x: at.x - ux * size * 0.45, y: at.y - uy * size * 0.45 };
  const half = size * 0.45;
  return [
    tip,
    { x: base.x - uy * half, y: base.y + ux * half },
    { x: base.x + uy * half, y: base.y - ux * half },
  ];
}

function markOf(
  command: Command,
  home: Point,
  heading: MovementMark['heading'],
  done: number,
  arrivesAt: number,
): MovementMark {
  const away = command.target;
  const [from, to] = heading === 'out' ? [home, away] : [away, home];
  return {
    command,
    home,
    away: { x: away.x, y: away.y },
    at: { x: from.x + (to.x - from.x) * done, y: from.y + (to.y - from.y) * done },
    heading,
    arrivesAt,
  };
}

/** How far along a trip from `from` to `to` is at `now`, from 0 to 1. */
function progress(now: number, from: number, to: number): number {
  return to > from ? Math.min(1, Math.max(0, (now - from) / (to - from))) : 1;
}
