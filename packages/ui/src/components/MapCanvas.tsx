import { carryCapacity, type MapVillage } from '@druid/shared';
import { select } from 'd3-selection';
import 'd3-transition';
import { zoom, zoomIdentity, type D3ZoomEvent, type ZoomBehavior } from 'd3-zoom';
import {
  Fragment,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
} from 'react';
import { useWidth } from '../hooks/useWidth';
import { useI18n } from '../i18n';
import { drawMap, LABELS_LEFT, LABELS_TOP, type MapScene } from '../lib/draw-map';
import { countdown, unitOrder, villageText } from '../lib/game';
import type { MapPlace } from '../lib/map-memory';
import { Units } from './UnitIcon';
import { rich } from '../lib/rich';
import { ResourceTotal } from './ResourceIcon';
import {
  cellKey,
  centreOf,
  continent,
  distance,
  KIND_COLORS,
  KIND_TOKENS,
  squareAt,
  visibleBounds,
  type Bounds,
  type LoadedWorld,
  type Extent,
  type Point,
  type VillageKind,
  type View,
} from '../lib/map';
import {
  movementNear,
  movementsAt,
  onScreen,
  type MovementMark,
  type Troops,
} from '../lib/movements';

/** The most a square can be zoomed to, in pixels across. */
const MAX_SCALE = 48;
/** Width before the frame is measured (and in tests, which have no layout). */
const DEFAULT_WIDTH = 640;
/** How far an arrow key moves the map, in squares. */
const KEY_STEP = 5;
const ZOOM_STEP = 1.5;

export interface MapCanvasHandle {
  /** Glides to centre a square. */
  centreOn(point: Point): void;
  zoomBy(factor: number): void;
}

/** About as tall as wide, within limits, so the map fits a screen. */
export function mapHeight(width: number): number {
  return Math.round(Math.min(560, Math.max(320, width * 0.72)));
}

/** The starting zoom: about 25 squares across the frame. */
export function startScale(width: number): number {
  return Math.min(32, Math.max(10, width / 25));
}

/** The least zoom: just enough for the whole area the map may show to fit the frame. */
export function minScale(width: number, height: number, area: Extent): number {
  return Math.min(width / (area.x1 - area.x0), height / (area.y1 - area.y0));
}

/** Tells d3-zoom the frame's size, how far it may zoom, and the area it may move over. */
function limit(
  zoomer: ZoomBehavior<HTMLCanvasElement, unknown>,
  width: number,
  height: number,
  area: Extent,
) {
  zoomer
    .extent([
      [0, 0],
      [width, height],
    ])
    .scaleExtent([minScale(width, height, area), MAX_SCALE])
    .translateExtent([
      [area.x0, area.y0],
      [area.x1, area.y1],
    ]);
}

/**
 * A view with a square in the middle of the frame, at a given zoom, but kept within the area.
 * (d3-zoom keeps drags and zooms within its limits, but applies a view it is given as is.)
 */
function viewOn(
  zoomer: ZoomBehavior<HTMLCanvasElement, unknown>,
  point: Point,
  { width, height, area }: { width: number; height: number; area: Extent },
  scale: number,
) {
  const zoom = Math.min(MAX_SCALE, Math.max(minScale(width, height, area), scale));
  const view = zoomIdentity
    .translate(width / 2, height / 2)
    .scale(zoom)
    .translate(-(point.x + 0.5), -(point.y + 0.5));
  return zoomer.constrain()(
    view,
    [
      [0, 0],
      [width, height],
    ],
    [
      [area.x0, area.y0],
      [area.x1, area.y1],
    ],
  );
}

/** A hovered troop movement: its command, and where its arrow was on screen. */
interface MovementHover {
  id: number;
  left: number;
  top: number;
}

interface Hover {
  village: MapVillage;
  /** The village's square on screen, for placing the tooltip. */
  left: number;
  right: number;
  top: number;
}

/**
 * The world's map on a canvas, moved by dragging (d3-zoom handles the mouse, the wheel and
 * touch) and redrawn once per animation frame while it moves. It stays over the continents
 * that have villages, plus one around them (`world.extent`).
 */
export function MapCanvas({
  world,
  kinds,
  troops,
  home,
  start,
  zoom: startZoom,
  selectedId,
  ownerOf,
  hintId,
  onSelect,
  onMove,
  onView,
  ref,
}: {
  world: LoadedWorld;
  /** The kind of each village of `world.villages`, in the same order. */
  kinds: readonly VillageKind[];
  /** The accounts' troop movements, drawn as arrows that move with the troops. */
  troops: Troops;
  home: MapVillage | undefined;
  /** The square the map starts on: in its middle, exactly. */
  start: Point;
  /** The zoom it starts at, in pixels a square; the usual one if not given. */
  zoom?: number;
  selectedId: number | null;
  ownerOf: (village: MapVillage) => string;
  /** The element that explains how to move the map. */
  hintId: string;
  onSelect: (id: number) => void;
  /** After each move: the squares in view and the one in the middle. */
  onMove: (bounds: Bounds, centre: Point) => void;
  /** After each move: where the map is, exactly, to start there again (see mapMemory). */
  onView?: (place: MapPlace) => void;
  ref?: Ref<MapCanvasHandle>;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = useWidth(frame) || DEFAULT_WIDTH;
  const height = mapHeight(width);
  const [hover, setHover] = useState<Hover | null>(null);
  const [movementHover, setMovementHover] = useState<MovementHover | null>(null);
  /** The time the hovered movement's tooltip counts down from. */
  const [now, setNow] = useState(() => Date.now());
  const [dragging, setDragging] = useState(false);
  const [centre, setCentre] = useState<Point>(() => ({
    x: Math.floor(start.x + 0.5),
    y: Math.floor(start.y + 0.5),
  }));

  // d3 calls back outside React, so what it needs lives in refs, refreshed after each render.
  const view = useRef<View>({ x: 0, y: 0, k: startScale(width) });
  const behaviour = useRef<ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const continentLabel = (number: number) => t('map.continent', { continent: String(number) });
  const latest = useRef({
    world,
    kinds,
    troops,
    home,
    selectedId,
    hover,
    movementHover,
    width,
    height,
    start,
    startZoom,
    onMove,
    onView,
    continentLabel,
  });
  const size = useRef<{ width: number; height: number } | null>(null);
  /** Until the user moves the map, resizing (and the first measurement) restarts its view. */
  const touched = useRef(false);
  const frameRequest = useRef(0);

  const draw = useCallback(() => {
    frameRequest.current = 0;
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const now = latest.current;
    const css = getComputedStyle(element);
    const token = (name: string) => css.getPropertyValue(name).trim();
    const scene: MapScene = {
      width: now.width,
      height: now.height,
      view: view.current,
      area: now.world.extent,
      villages: now.world.villages,
      kinds: now.kinds,
      home: now.home,
      selected: now.world.villages.find((village) => village.id === now.selectedId),
      hovered: now.hover?.village,
      movements: movementsAt(now.troops.commands, now.troops.villages, Date.now()),
      hoveredMovement: now.movementHover?.id,
      colors: {
        page: token('--page'),
        surface: token('--surface'),
        line: token('--grid'),
        ink2: token('--ink-2'),
        ground: token('--map-ground'),
        grid: token('--map-grid'),
        axis: token('--map-axis'),
        label: token('--map-label'),
        selected: token('--map-selected'),
        hovered: token('--map-hovered'),
        movements: { scout: token('--map-scout'), attack: token('--map-attack') },
        outline: token('--map-outline'),
        kinds: {
          own: token(KIND_TOKENS.own),
          players: token(KIND_TOKENS.players),
          barbarian: token(KIND_TOKENS.barbarian),
        },
      },
      continentLabel: now.continentLabel,
    };
    drawMap(context, scene, window.devicePixelRatio || 1);
  }, []);

  const redraw = useCallback(() => {
    if (!frameRequest.current) frameRequest.current = requestAnimationFrame(draw);
  }, [draw]);

  useLayoutEffect(() => {
    latest.current = {
      world,
      kinds,
      troops,
      home,
      selectedId,
      hover,
      movementHover,
      width,
      height,
      start,
      startZoom,
      onMove,
      onView,
      continentLabel,
    };
    redraw();
  });

  // Troops on the move: their arrows creep along once a second, as does a tooltip's countdown.
  const moving = troops.commands.length > 0;
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => {
      redraw();
      if (latest.current.movementHover) setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [moving, redraw]);

  // The colours come from CSS, so a switch between light and dark needs a new frame.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', redraw);
    return () => scheme.removeEventListener('change', redraw);
  }, [redraw]);

  // The canvas has as many pixels as the screen shows, and keeps its centre when resized.
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const ratio = window.devicePixelRatio || 1;
    element.width = Math.round(width * ratio);
    element.height = Math.round(height * ratio);
    const zoomer = behaviour.current;
    const before = size.current;
    size.current = { width, height };
    if (zoomer) {
      const selection = select(element);
      limit(zoomer, width, height, latest.current.world.extent);
      if (!touched.current) {
        const frameNow = { width, height, area: latest.current.world.extent };
        zoomer.transform(
          selection,
          viewOn(
            zoomer,
            latest.current.start,
            frameNow,
            latest.current.startZoom ?? startScale(width),
          ),
        );
      } else if (before && (before.width !== width || before.height !== height)) {
        const { k } = view.current;
        zoomer.translateBy(
          selection,
          (width - before.width) / 2 / k,
          (height - before.height) / 2 / k,
        );
        // A bigger frame may need more zoom to stay within the area.
        zoomer.scaleBy(selection, 1);
      }
    }
    redraw();
  }, [width, height, redraw]);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const initial = latest.current;
    const zoomer = zoom<HTMLCanvasElement, unknown>()
      // A click that moved less than this is a click, not a drag.
      .clickDistance(4)
      .on('start', (event: D3ZoomEvent<HTMLCanvasElement, unknown>) => {
        setHover(null);
        setMovementHover(null);
        const type = (event.sourceEvent as Event | null)?.type;
        if (type) touched.current = true;
        if (type === 'mousedown' || type === 'touchstart') setDragging(true);
      })
      .on('zoom', (event: D3ZoomEvent<HTMLCanvasElement, unknown>) => {
        view.current = { x: event.transform.x, y: event.transform.y, k: event.transform.k };
        redraw();
      })
      .on('end', () => {
        setDragging(false);
        const { width: w, height: h, onMove: report, onView: keep } = latest.current;
        const middle = centreOf(view.current, w, h);
        setCentre(middle);
        report(visibleBounds(view.current, w, h), middle);
        // The square exactly in the middle, as viewOn takes it.
        const { x, y, k } = view.current;
        keep?.({ centre: { x: (w / 2 - x) / k - 0.5, y: (h / 2 - y) / k - 0.5 }, scale: k });
      });
    limit(zoomer, initial.width, initial.height, initial.world.extent);
    behaviour.current = zoomer;
    const selection = select(element).call(zoomer);
    zoomer.transform(
      selection,
      viewOn(
        zoomer,
        initial.start,
        { width: initial.width, height: initial.height, area: initial.world.extent },
        initial.startZoom ?? startScale(initial.width),
      ),
    );
    return () => {
      selection.on('.zoom', null);
      behaviour.current = null;
    };
  }, [redraw]);

  // A new hour's map may reach a new continent; the map then keeps its view within the new area.
  const area = world.extent;
  useEffect(() => {
    const element = canvas.current;
    const zoomer = behaviour.current;
    if (!element || !zoomer) return;
    const { width: w, height: h } = latest.current;
    limit(zoomer, w, h, area);
    zoomer.scaleBy(select(element), 1);
  }, [area]);

  const glide = useCallback((move: 'to' | 'by' | 'scale', a: number, b = 0, duration = 500) => {
    const element = canvas.current;
    const zoomer = behaviour.current;
    if (!element || !zoomer) return;
    touched.current = true;
    const transition = select(element)
      .transition()
      .duration(prefersReducedMotion() ? 0 : duration);
    if (move === 'by') zoomer.translateBy(transition, a, b);
    else if (move === 'scale') zoomer.scaleBy(transition, a);
    else {
      // Going somewhere zooms back in to at least the starting zoom, but never out.
      const { width: w, height: h, world: now } = latest.current;
      const scale = Math.max(view.current.k, startScale(w));
      const frameNow = { width: w, height: h, area: now.extent };
      zoomer.transform(transition, viewOn(zoomer, { x: a, y: b }, frameNow, scale));
    }
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      centreOn: (point) => glide('to', point.x, point.y),
      zoomBy: (factor) => glide('scale', factor, 0, 250),
    }),
    [glide],
  );

  /** Where the pointer is on the map, unless over the coordinates along the edges. */
  const pointerAt = (event: MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    return px < LABELS_LEFT || py < LABELS_TOP ? undefined : { px, py };
  };

  /** The village under the pointer; pointer and click events are both mouse events. */
  const villageAt = (event: MouseEvent<HTMLCanvasElement>) => {
    const pointer = pointerAt(event);
    if (!pointer) return undefined;
    const square = squareAt(view.current, pointer.px, pointer.py);
    return world.byCell.get(cellKey(square.x, square.y));
  };

  /** The arrow of a troop movement under the pointer, which comes before the village there. */
  const movementAt = (event: MouseEvent<HTMLCanvasElement>) => {
    const pointer = pointerAt(event);
    if (!pointer) return undefined;
    const marks = movementsAt(troops.commands, troops.villages, Date.now());
    return movementNear(marks, view.current, pointer.px, pointer.py);
  };

  const hoveredMark =
    movementHover &&
    movementsAt(
      troops.commands.filter((command) => command.id === movementHover.id),
      troops.villages,
      now,
    )[0];

  const keys: Record<string, () => void> = {
    ArrowLeft: () => glide('by', KEY_STEP, 0, 200),
    ArrowRight: () => glide('by', -KEY_STEP, 0, 200),
    ArrowUp: () => glide('by', 0, KEY_STEP, 200),
    ArrowDown: () => glide('by', 0, -KEY_STEP, 200),
    '+': () => glide('scale', ZOOM_STEP, 0, 250),
    '=': () => glide('scale', ZOOM_STEP, 0, 250),
    '-': () => glide('scale', 1 / ZOOM_STEP, 0, 250),
  };

  return (
    <div ref={frame} className="relative">
      <canvas
        ref={canvas}
        role="application"
        tabIndex={0}
        aria-label={t('map.canvasLabel', {
          coordinates: t('map.coordinatesText', { x: String(centre.x), y: String(centre.y) }),
        })}
        aria-describedby={hintId}
        style={{
          width,
          height,
          cursor: dragging ? 'grabbing' : hover || movementHover ? 'pointer' : 'grab',
        }}
        className="block touch-none rounded-md border border-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        onPointerMove={(event) => {
          if (dragging) return;
          const mark = movementAt(event);
          if (mark) {
            if (mark.command.id !== movementHover?.id) {
              const spot = onScreen(mark.at, view.current);
              setMovementHover({ id: mark.command.id, left: spot.x, top: spot.y });
              setNow(Date.now());
            }
            if (hover) setHover(null);
            return;
          }
          if (movementHover) setMovementHover(null);
          const village = villageAt(event);
          if (village?.id === hover?.village.id) return;
          const { x, y, k } = view.current;
          setHover(
            village
              ? {
                  village,
                  left: x + village.x * k,
                  right: x + (village.x + 1) * k,
                  top: y + village.y * k,
                }
              : null,
          );
        }}
        onPointerLeave={() => {
          setHover(null);
          setMovementHover(null);
        }}
        onClick={(event) => {
          // An arrow opens the village the troops are going to or coming back from.
          const target = movementAt(event)?.command.target;
          const village = target ? world.byCell.get(cellKey(target.x, target.y)) : villageAt(event);
          if (village) onSelect(village.id);
        }}
        onKeyDown={(event: KeyboardEvent<HTMLCanvasElement>) => {
          const action = keys[event.key];
          if (!action) return;
          event.preventDefault();
          action();
        }}
      />
      {movementHover && hoveredMark && !dragging && (
        <MovementTooltip
          mark={hoveredMark}
          troops={troops}
          now={now}
          style={
            movementHover.left > width / 2
              ? { right: width - movementHover.left + 14, top: movementHover.top - 10 }
              : { left: movementHover.left + 14, top: movementHover.top - 10 }
          }
        />
      )}
      {hover && !dragging && (
        <MapTooltip
          village={hover.village}
          kind={kinds[world.villages.indexOf(hover.village)] ?? 'players'}
          owner={ownerOf(hover.village)}
          home={home}
          style={
            hover.left > width / 2
              ? { right: width - hover.left + 6, top: hover.top }
              : { left: hover.right + 6, top: hover.top }
          }
        />
      )}
    </div>
  );
}

function MapTooltip({
  village,
  kind,
  owner,
  home,
  style,
}: {
  village: MapVillage;
  kind: VillageKind;
  owner: string;
  home: MapVillage | undefined;
  style: { left?: number; right?: number; top: number };
}) {
  const { t } = useI18n();
  return (
    <div
      className="pointer-events-none absolute z-10 w-max max-w-60 rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-md"
      style={style}
    >
      <div className="text-sm font-semibold tabular-nums">
        {t('map.villagePoints', { points: village.points })}
      </div>
      <div className="break-words">{village.name}</div>
      <div className="text-ink-2 tabular-nums">
        {t('map.coordinatesText', { x: String(village.x), y: String(village.y) })} ·{' '}
        {t('map.continent', { continent: String(continent(village)) })}
      </div>
      <div className="mt-1 flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-0.5 w-3 rounded"
          style={{ background: KIND_COLORS[kind] }}
        />
        {owner}
      </div>
      {home && home.id !== village.id && (
        <div className="text-ink-2">
          {t('map.fromHome', {
            distance: t('map.squares', { count: Math.round(distance(home, village) * 10) / 10 }),
            village: home.name,
          })}
        </div>
      )}
    </div>
  );
}

/** What a troop movement is: where to, with what, and when it gets there and back. */
function MovementTooltip({
  mark,
  troops,
  now,
  style,
}: {
  mark: MovementMark;
  troops: Troops;
  now: number;
  style: { left?: number; right?: number; top: number };
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const { command } = mark;
  const out = mark.heading === 'out';
  const origin = troops.villages.get(command.villageId);
  const time = (at: number) => i18n.formatTime(new Date(at).toISOString());
  const departed = Date.parse(command.departedAt);
  const arrives = Date.parse(command.arrivesAt);
  const returns = command.returnsAt ? Date.parse(command.returnsAt) : 2 * arrives - departed;
  const expected = troops.expected.get(command.id);
  const amount = (value: number) => <ResourceTotal>{i18n.formatNumber(value)}</ResourceTotal>;
  const loads = [
    troops.config &&
      rich((marks) => t('map.movementCarry', marks), {
        carry: amount(carryCapacity(command.units, troops.config)),
      }),
    expected !== undefined &&
      rich((marks) => t('map.movementExpected', marks), { expected: amount(expected) }),
  ].filter((load) => load !== null && load !== false && load !== undefined);
  return (
    <div
      className="pointer-events-none absolute z-10 w-max max-w-72 space-y-0.5 rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-md"
      style={style}
    >
      <div className="text-sm font-semibold">
        {t(out ? 'game.attack' : 'game.return', { village: villageText(command.target, t) })}
      </div>
      {origin && (
        <div className="text-ink-2">
          {t(out ? 'map.movementFrom' : 'map.movementTo', { village: villageText(origin, t) })}
        </div>
      )}
      <div className="tabular-nums">
        {t(out ? 'map.movementArrives' : 'map.movementHome', {
          time: time(mark.arrivesAt),
          left: countdown(mark.arrivesAt - now),
        })}
      </div>
      {out && command.type === 'attack' && (
        <div className="text-ink-2 tabular-nums">
          {t('map.movementBack', { time: time(returns) })}
        </div>
      )}
      <div className="pt-0.5">
        <Units units={command.units} order={unitOrder(troops.config)} />
      </div>
      {loads.length > 0 && (
        <div className="text-ink-2">
          {loads.map((load, index) => (
            <Fragment key={index}>
              {index > 0 && ' · '}
              {load}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
