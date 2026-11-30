import type { Point } from './map';

/**
 * Where a world's map was left: the square in its middle, exactly (in fractions of a
 * square), and its zoom (pixels a square). No zoom: the starting one.
 */
export interface MapPlace {
  centre: Point;
  scale?: number;
}

const places = new Map<string, MapPlace>();
let shownWorld: string | null = null;
let listed = false;

/**
 * The map as it was left, kept while the page is open: only the open tab's card exists, so
 * going to another tab and back would otherwise start the map afresh.
 */
export const mapMemory = {
  place: (world: string): MapPlace | undefined => places.get(world),
  remember(world: string, place: MapPlace): void {
    places.set(world, place);
  },
  /** Opens the world's map on a square next time, at the zoom it was left at. */
  centreOn(world: string, centre: Point): void {
    places.set(world, { centre, scale: places.get(world)?.scale });
    shownWorld = world;
  },
  /** The world whose map was shown last. */
  world: (): string | null => shownWorld,
  showWorld(world: string): void {
    shownWorld = world;
  },
  /** Whether the villages were shown as a list rather than on the map. */
  listed: (): boolean => listed,
  showList(asList: boolean): void {
    listed = asList;
  },
  /** For tests: each starts with a map that remembers nothing. */
  forget(): void {
    places.clear();
    shownWorld = null;
    listed = false;
  },
};
