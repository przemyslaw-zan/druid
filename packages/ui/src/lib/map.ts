import type { MapVillage, WorldMap } from '@druid/shared';

/** What a village is to the user: theirs, another player's, or barbarian. */
export type VillageKind = 'own' | 'players' | 'barbarian';

export const VILLAGE_KINDS: readonly VillageKind[] = ['own', 'players', 'barbarian'];

/** The colour token of each kind (categorical slots 1-3, see styles.css). */
export const KIND_TOKENS: Record<VillageKind, string> = {
  own: '--map-own',
  players: '--map-players',
  barbarian: '--map-barbarian',
};

/** The same colours for CSS; a canvas reads the tokens' values instead. */
export const KIND_COLORS: Record<VillageKind, string> = {
  own: `var(${KIND_TOKENS.own})`,
  players: `var(${KIND_TOKENS.players})`,
  barbarian: `var(${KIND_TOKENS.barbarian})`,
};

export function villageKind(village: MapVillage, ownPlayers: ReadonlySet<number>): VillageKind {
  if (village.playerId === 0) return 'barbarian';
  return ownPlayers.has(village.playerId) ? 'own' : 'players';
}

export interface Point {
  x: number;
  y: number;
}

/** Straight-line distance in squares, as the game measures travel. */
export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** The continent number, e.g. 54 for (484|542): the hundreds of y, then of x. */
export function continent({ x, y }: Point): number {
  return Math.floor(y / 100) * 10 + Math.floor(x / 100);
}

/** "484|542", "484 542" or "(484|542)" to a point; anything else is undefined. */
export function parseCoordinates(text: string): Point | undefined {
  const match = /^\s*\(?\s*(\d{1,3})\s*[|,;\s]\s*(\d{1,3})\s*\)?\s*$/.exec(text);
  return match ? { x: Number(match[1]), y: Number(match[2]) } : undefined;
}

/** Round ticks from 0 up to at least `max`, about `count` of them (1, 2 or 5 × 10ⁿ apart). */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const rough = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((factor) => factor * magnitude >= rough) ?? 10) * magnitude;
  const ticks: number[] = [];
  for (let value = 0; value < max + step; value += step) ticks.push(value);
  return ticks;
}

/** A world's map, loaded for drawing and looking villages up by square. */
export interface LoadedWorld {
  villages: MapVillage[];
  /** By square: see {@link cellKey}. */
  byCell: Map<number, MapVillage>;
  players: Map<number, { name: string; allyId: number }>;
  /** Tribe tags by tribe id. */
  tribes: Map<number, string>;
  /** Where the map may be moved: see {@link populatedExtent}. */
  extent: Extent;
}

/** One number per square, for looking villages up by position. */
export function cellKey(x: number, y: number): number {
  return x * 1000 + y;
}

export function loadWorld(map: WorldMap): LoadedWorld {
  const villages = map.villages.map(([id, name, x, y, playerId, points]) => ({
    id,
    name,
    x,
    y,
    playerId,
    points,
  }));
  return {
    villages,
    byCell: new Map(villages.map((village) => [cellKey(village.x, village.y), village])),
    players: new Map(map.players.map(([id, name, allyId]) => [id, { name, allyId }])),
    tribes: new Map(map.allies),
    extent: populatedExtent(villages),
  };
}

/** A part of the map, from the top-left corner of one square to the far edge of another. */
export interface Extent {
  x0: number;
  y0: number;
  /** Right edge: the first column outside. */
  x1: number;
  /** Bottom edge: the first row outside. */
  y1: number;
}

/** The whole world: coordinates run from 0 to 999. */
export const WORLD_EXTENT: Extent = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
const CONTINENT = 100;

/**
 * The continents that have villages, plus one empty continent all around them for room to
 * move: there is nothing to see further out. A world without villages yet keeps all of it.
 */
export function populatedExtent(villages: readonly Point[]): Extent {
  if (villages.length === 0) return WORLD_EXTENT;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y } of villages) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const continentStart = (value: number) => Math.floor(value / CONTINENT) * CONTINENT;
  return {
    x0: Math.max(WORLD_EXTENT.x0, continentStart(left) - CONTINENT),
    y0: Math.max(WORLD_EXTENT.y0, continentStart(top) - CONTINENT),
    x1: Math.min(WORLD_EXTENT.x1, continentStart(right) + 2 * CONTINENT),
    y1: Math.min(WORLD_EXTENT.y1, continentStart(bottom) + 2 * CONTINENT),
  };
}

/** "Gracz_1 [SCH]", "Gracz_1", or the text for a barbarian village. */
export function ownerLabel(
  village: MapVillage,
  world: LoadedWorld,
  nobody: string,
  withTribe: (player: string, tribe: string) => string,
): string {
  if (village.playerId === 0) return nobody;
  const player = world.players.get(village.playerId);
  if (!player) return `#${village.playerId}`;
  const tribe = world.tribes.get(player.allyId);
  return tribe ? withTribe(player.name, tribe) : player.name;
}

/** A rectangle of squares, corners included. */
export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function villagesIn(villages: readonly MapVillage[], bounds: Bounds): MapVillage[] {
  return villages.filter(
    (v) => v.x >= bounds.x0 && v.x <= bounds.x1 && v.y >= bounds.y0 && v.y <= bounds.y1,
  );
}

/**
 * How the map sits on screen, as d3-zoom describes it: square (x, y) is drawn at pixel
 * (view.x + x * view.k, view.y + y * view.k), so k is the size of a square in pixels.
 */
export interface View {
  x: number;
  y: number;
  k: number;
}

/** The squares at least partly visible in a frame of the given size. */
export function visibleBounds(view: View, width: number, height: number): Bounds {
  return {
    x0: Math.floor(-view.x / view.k),
    y0: Math.floor(-view.y / view.k),
    x1: Math.floor((width - view.x) / view.k),
    y1: Math.floor((height - view.y) / view.k),
  };
}

/** The square under a pixel of the frame. */
export function squareAt(view: View, px: number, py: number): Point {
  return { x: Math.floor((px - view.x) / view.k), y: Math.floor((py - view.y) / view.k) };
}

/** The square in the middle of the frame. */
export function centreOf(view: View, width: number, height: number): Point {
  return squareAt(view, width / 2, height / 2);
}
