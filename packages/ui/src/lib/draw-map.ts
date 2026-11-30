import type { MapVillage } from '@druid/shared';
import { VILLAGE_KINDS, visibleBounds, type Extent, type VillageKind, type View } from './map';
import {
  arrowPoints,
  movementKind,
  MOVEMENT_KINDS,
  onScreen,
  type MovementKind,
  type MovementMark,
} from './movements';

/** An arrow's size in pixels, whatever the zoom; bigger while hovered. */
const ARROW_SIZE = 14;
const HOVERED_ARROW_SIZE = 18;

/** Bands along the top and left edges where the coordinates are written. */
export const LABELS_TOP = 18;
export const LABELS_LEFT = 34;

export interface MapColors {
  /** Behind the cards: shown outside the area the map may show. */
  page: string;
  /** The bands along the edges with the coordinates: the cards' surface, line and ink. */
  surface: string;
  line: string;
  ink2: string;
  /** The map itself, the same in light and dark mode, as the game draws it. */
  ground: string;
  grid: string;
  axis: string;
  /** The continents' names, and the rings round the selected and the hovered village. */
  label: string;
  selected: string;
  hovered: string;
  /** Troop movements, by kind; their arrows are outlined to stand out over villages. */
  movements: Record<MovementKind, string>;
  outline: string;
  kinds: Record<VillageKind, string>;
}

export interface MapScene {
  width: number;
  height: number;
  view: View;
  /** The area the map may show; outside it is shaded as the end of the map. */
  area: Extent;
  villages: readonly MapVillage[];
  /** The kind of each village, in the same order. */
  kinds: readonly VillageKind[];
  home: MapVillage | undefined;
  selected: MapVillage | undefined;
  hovered: MapVillage | undefined;
  /** The account's troop movements under way, and the one hovered (by command id). */
  movements: readonly MovementMark[];
  hoveredMovement: number | undefined;
  colors: MapColors;
  continentLabel: (continent: number) => string;
}

/**
 * Draws the map: squares, continent borders, villages (with a 2 px gap that grows and
 * shrinks with the zoom), the home dot, the selected and hovered rings, and coordinates
 * along the edges. Called for every frame while the map moves, so it stays allocation-light.
 */
export function drawMap(context: CanvasRenderingContext2D, scene: MapScene, pixelRatio: number) {
  const { width, height, view, colors } = scene;
  const { k } = view;
  const left = (x: number) => view.x + x * k;
  const top = (y: number) => view.y + y * k;
  const bounds = visibleBounds(view, width, height);

  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.fillStyle = colors.ground;
  context.fillRect(0, 0, width, height);
  context.lineWidth = 1;

  // One square apart only when squares are big enough to tell apart.
  if (k >= 10) {
    context.strokeStyle = colors.grid;
    context.beginPath();
    for (let x = bounds.x0; x <= bounds.x1 + 1; x++) verticalLine(context, left(x), height);
    for (let y = bounds.y0; y <= bounds.y1 + 1; y++) horizontalLine(context, top(y), width);
    context.stroke();
  }
  context.strokeStyle = colors.axis;
  context.beginPath();
  for (let x = Math.ceil(bounds.x0 / 100) * 100; x <= bounds.x1 + 1; x += 100) {
    verticalLine(context, left(x), height);
  }
  for (let y = Math.ceil(bounds.y0 / 100) * 100; y <= bounds.y1 + 1; y += 100) {
    horizontalLine(context, top(y), width);
  }
  context.stroke();

  const gap = k >= 10 ? 2 : k >= 4 ? 1 : 0;
  const size = Math.max(k - 2 * gap, 1);
  const radius = k >= 12 ? 3 : 0;
  for (const kind of VILLAGE_KINDS) {
    context.fillStyle = colors.kinds[kind];
    context.beginPath();
    scene.villages.forEach((village, index) => {
      if (scene.kinds[index] !== kind) return;
      if (village.x < bounds.x0 || village.x > bounds.x1) return;
      if (village.y < bounds.y0 || village.y > bounds.y1) return;
      const x = left(village.x) + gap;
      const y = top(village.y) + gap;
      if (radius > 0) context.roundRect(x, y, size, size, radius);
      else context.rect(x, y, size, size);
    });
    context.fill();
  }

  if (scene.home && k >= 8) {
    context.fillStyle = colors.ground;
    context.beginPath();
    context.arc(
      left(scene.home.x) + k / 2,
      top(scene.home.y) + k / 2,
      Math.max(2, k * 0.14),
      0,
      2 * Math.PI,
    );
    context.fill();
  }
  ring(context, scene.hovered, colors.hovered, left, top, k);
  ring(context, scene.selected, colors.selected, left, top, k);
  drawMovements(context, scene);

  // Beyond the area there is nothing: shade it, so its edge reads as the end of the map.
  const { area } = scene;
  const areaLeft = Math.max(0, left(area.x0));
  const areaRight = Math.min(width, left(area.x1));
  const areaTop = Math.max(0, top(area.y0));
  const areaBottom = Math.min(height, top(area.y1));
  context.fillStyle = colors.page;
  context.fillRect(0, 0, areaLeft, height);
  context.fillRect(areaRight, 0, width - areaRight, height);
  context.fillRect(areaLeft, 0, areaRight - areaLeft, areaTop);
  context.fillRect(areaLeft, areaBottom, areaRight - areaLeft, height - areaBottom);

  if (k < 10 && k * 100 >= 120) {
    context.fillStyle = colors.label;
    context.font = '12px system-ui, -apple-system, "Segoe UI", sans-serif';
    context.textAlign = 'left';
    context.textBaseline = 'top';
    const first = (from: number, edge: number) => Math.max(from, edge) / 100;
    const last = (to: number, edge: number) => Math.min(to, edge - 1);
    for (
      let cx = Math.floor(first(bounds.x0, area.x0));
      cx * 100 <= last(bounds.x1, area.x1);
      cx++
    ) {
      for (
        let cy = Math.floor(first(bounds.y0, area.y0));
        cy * 100 <= last(bounds.y1, area.y1);
        cy++
      ) {
        const x = Math.max(left(cx * 100), LABELS_LEFT) + 6;
        const y = Math.max(top(cy * 100), LABELS_TOP) + 6;
        context.fillText(scene.continentLabel(cy * 10 + cx), x, y);
      }
    }
  }

  drawCoordinates(context, scene, bounds, left, top);
}

function drawCoordinates(
  context: CanvasRenderingContext2D,
  { width, height, view, colors, area }: MapScene,
  bounds: ReturnType<typeof visibleBounds>,
  left: (x: number) => number,
  top: (y: number) => number,
) {
  context.fillStyle = colors.surface;
  context.fillRect(0, 0, width, LABELS_TOP);
  context.fillRect(0, 0, LABELS_LEFT, height);
  context.strokeStyle = colors.line;
  context.beginPath();
  horizontalLine(context, LABELS_TOP, width);
  verticalLine(context, LABELS_LEFT, height);
  context.stroke();

  // Labels at least 36 px apart: every square when zoomed in, every 100 when far out.
  const step = [1, 2, 5, 10, 20, 50, 100, 200].find((s) => s * view.k >= 36) ?? 500;
  context.fillStyle = colors.ink2;
  context.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
  context.textBaseline = 'middle';
  context.textAlign = 'center';
  for (
    let x = Math.ceil(Math.max(bounds.x0, area.x0) / step) * step;
    x <= Math.min(bounds.x1, area.x1 - 1);
    x += step
  ) {
    const at = left(x + 0.5);
    const half = context.measureText(String(x)).width / 2;
    // Only labels that fit whole between the corner and the right edge.
    if (at - half > LABELS_LEFT + 2 && at + half < width - 2) {
      context.fillText(String(x), at, LABELS_TOP / 2);
    }
  }
  context.textAlign = 'right';
  for (
    let y = Math.ceil(Math.max(bounds.y0, area.y0) / step) * step;
    y <= Math.min(bounds.y1, area.y1 - 1);
    y += step
  ) {
    const at = top(y + 0.5);
    if (at > LABELS_TOP + 8 && at < height - 7) context.fillText(String(y), LABELS_LEFT - 6, at);
  }
}

/**
 * Each troop movement: a dashed line between the two villages, and over it an arrow where
 * the troops are now, pointing the way they go, both in the colour of its kind (scouts
 * alone, or an attack); the arrow has an outline so it stands out over villages.
 */
function drawMovements(
  context: CanvasRenderingContext2D,
  { movements, hoveredMovement, view, colors }: MapScene,
) {
  if (movements.length === 0) return;
  context.save();
  context.lineWidth = 1.5;
  context.setLineDash([6, 4]);
  for (const kind of MOVEMENT_KINDS) {
    if (!movements.some((mark) => movementKind(mark.command) === kind)) continue;
    context.strokeStyle = colors.movements[kind];
    context.beginPath();
    for (const mark of movements) {
      if (movementKind(mark.command) !== kind) continue;
      const home = onScreen(mark.home, view);
      const away = onScreen(mark.away, view);
      context.moveTo(home.x, home.y);
      context.lineTo(away.x, away.y);
    }
    context.stroke();
  }
  context.setLineDash([]);
  context.lineJoin = 'round';
  for (const mark of movements) {
    const [from, to] = mark.heading === 'out' ? [mark.home, mark.away] : [mark.away, mark.home];
    const size = mark.command.id === hoveredMovement ? HOVERED_ARROW_SIZE : ARROW_SIZE;
    const [tip, left, right] = arrowPoints(
      onScreen(mark.at, view),
      { x: to.x - from.x, y: to.y - from.y },
      size,
    );
    context.beginPath();
    context.moveTo(tip.x, tip.y);
    context.lineTo(left.x, left.y);
    context.lineTo(right.x, right.y);
    context.closePath();
    context.lineWidth = 3;
    context.strokeStyle = colors.outline;
    context.stroke();
    context.fillStyle = colors.movements[movementKind(mark.command)];
    context.fill();
  }
  context.restore();
}

function ring(
  context: CanvasRenderingContext2D,
  village: MapVillage | undefined,
  color: string,
  left: (x: number) => number,
  top: (y: number) => number,
  k: number,
) {
  if (!village) return;
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.beginPath();
  context.roundRect(left(village.x) + 1, top(village.y) + 1, k - 2, k - 2, k >= 12 ? 4 : 1);
  context.stroke();
  context.lineWidth = 1;
}

/** Lines on whole pixels plus a half, so a 1 px line stays sharp. */
function verticalLine(context: CanvasRenderingContext2D, x: number, height: number) {
  const at = Math.round(x) + 0.5;
  context.moveTo(at, 0);
  context.lineTo(at, height);
}

function horizontalLine(context: CanvasRenderingContext2D, y: number, width: number) {
  const at = Math.round(y) + 0.5;
  context.moveTo(0, at);
  context.lineTo(width, at);
}
