import type { Command, MapVillage, UnitCounts } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { drawMap, type MapScene } from './draw-map';
import type { MovementMark } from './movements';

/** A 2D context that records what is drawn instead of drawing it. */
function recordingContext() {
  const squares: { x: number; y: number; size: number; fill: string }[] = [];
  const texts: string[] = [];
  /** Each path stroked or filled: its points, how, and whether it was dashed. */
  const paths: { points: number[][]; dashed: boolean; stroke?: string; fill?: string }[] = [];
  let points: number[][] = [];
  let dash: number[] = [];
  const context = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'top',
    setTransform() {},
    fillRect() {},
    lineJoin: 'miter',
    save() {},
    restore() {},
    setLineDash(segments: number[]) {
      dash = segments;
    },
    beginPath() {
      points = [];
    },
    moveTo(x: number, y: number) {
      points.push([x, y]);
    },
    lineTo(x: number, y: number) {
      points.push([x, y]);
    },
    closePath() {},
    stroke() {
      paths.push({ points, dashed: dash.length > 0, stroke: String(this.strokeStyle) });
    },
    fill() {
      paths.push({ points, dashed: false, fill: String(this.fillStyle) });
    },
    arc() {},
    rect(x: number, y: number, size: number) {
      squares.push({ x, y, size, fill: String(this.fillStyle) });
    },
    roundRect(x: number, y: number, size: number) {
      squares.push({ x, y, size, fill: String(this.fillStyle) });
    },
    fillText(text: string) {
      texts.push(text);
    },
    measureText(text: string) {
      return { width: text.length * 6 };
    },
  };
  return { context: context as unknown as CanvasRenderingContext2D, squares, texts, paths };
}

const village = (id: number, x: number, y: number, playerId = 0): MapVillage => ({
  id,
  name: `W${id}`,
  x,
  y,
  playerId,
  points: 100,
});

function scene(overrides: Partial<MapScene> = {}): MapScene {
  const villages = [village(1, 484, 542, 7), village(2, 483, 542), village(3, 700, 700)];
  return {
    width: 640,
    height: 461,
    view: { x: 320 - 484.5 * 25.6, y: 230.5 - 542.5 * 25.6, k: 25.6 },
    area: { x0: 300, y0: 300, x1: 800, y1: 800 },
    villages,
    kinds: ['own', 'barbarian', 'barbarian'],
    home: villages[0],
    selected: undefined,
    hovered: undefined,
    movements: [],
    hoveredMovement: undefined,
    colors: {
      page: 'page',
      surface: 'surface',
      line: 'line',
      ink2: 'ink2',
      ground: 'green',
      grid: 'grid',
      axis: 'axis',
      label: 'label',
      selected: 'selected',
      hovered: 'hovered',
      movements: { scout: 'blue', attack: 'red' },
      outline: 'white',
      kinds: { own: 'yellow', players: 'brown', barbarian: 'gray' },
    },
    continentLabel: (number) => `K${number}`,
    ...overrides,
  };
}

/** Light cavalry (or the units given) from (484|542) halfway to (480|542). */
function movement(
  heading: MovementMark['heading'],
  units: UnitCounts = { light: 2 },
): MovementMark {
  const command: Command = {
    id: 9,
    type: 'attack',
    villageId: 1,
    target: { id: 4, name: 'W4', x: 480, y: 542 },
    targetPlayerId: 0,
    departedAt: '2026-11-28T10:00:00.000Z',
    arrivesAt: '2026-11-28T10:40:00.000Z',
    returnsAt: '2026-11-28T11:20:00.000Z',
    units,
  };
  return {
    command,
    home: { x: 484, y: 542 },
    away: { x: 480, y: 542 },
    at: { x: 482, y: 542 },
    heading,
    arrivesAt: Date.parse(heading === 'out' ? command.arrivesAt : command.returnsAt!),
  };
}

describe('drawMap', () => {
  it('draws the villages in view in their kind’s colour, leaving a gap around each', () => {
    const { context, squares } = recordingContext();

    drawMap(context, scene(), 1);

    const villages = squares.filter((square) => square.size < 25.6);
    expect(villages.map((square) => square.fill).sort()).toEqual(['gray', 'yellow']);
    expect(villages[0]?.size).toBeCloseTo(25.6 - 4);
  });

  it('rings the selected village', () => {
    const plain = recordingContext();
    drawMap(plain.context, scene(), 1);
    const ringed = recordingContext();

    drawMap(ringed.context, scene({ selected: village(2, 483, 542) }), 1);

    expect(ringed.squares.length).toBe(plain.squares.length + 1);
  });

  it('draws a troop movement as a dashed line between the villages, with an arrow on it', () => {
    const { context, paths } = recordingContext();

    drawMap(context, scene({ movements: [movement('out')] }), 1);

    // The line runs between the middles of (484|542) and (480|542).
    const line = paths.find((path) => path.dashed);
    expect(line?.points).toEqual([
      [320, 230.5],
      [expect.closeTo(320 - 4 * 25.6) as number, 230.5],
    ]);
    // An attack: the line in its colour, and the arrow filled with it, halfway along,
    // pointing towards the target (left).
    expect(line?.stroke).toBe('red');
    const arrow = paths.find((path) => path.fill === 'red');
    const [tip, ...base] = arrow!.points;
    expect(tip![0]).toBeCloseTo(320 - 2 * 25.6 - 14 * 0.55);
    expect(base.every(([x]) => x! > tip![0]!)).toBe(true);
    // Outlined, so it stands out over a village.
    expect(paths.some((path) => path.stroke === 'white' && path.points.length === 3)).toBe(true);
  });

  it('draws scouts alone in the blue of a scouting report', () => {
    const { context, paths } = recordingContext();

    drawMap(context, scene({ movements: [movement('out', { spy: 1 })] }), 1);

    expect(paths.find((path) => path.dashed)?.stroke).toBe('blue');
    expect(paths.some((path) => path.fill === 'blue' && path.points.length === 3)).toBe(true);
    expect(paths.some((path) => path.fill === 'red')).toBe(false);
  });

  it('draws the map on its green ground in light and dark mode alike', () => {
    const { context } = recordingContext();
    const fills: string[] = [];
    const fillRect = () => fills.push(context.fillStyle as string);
    Object.assign(context, { fillRect });

    drawMap(context, scene(), 1);

    expect(fills[0]).toBe('green');
  });

  it('turns the arrow round on the way back, and draws it bigger while hovered', () => {
    const { context, paths } = recordingContext();

    drawMap(context, scene({ movements: [movement('back')], hoveredMovement: 9 }), 1);

    const [tip] = paths.find((path) => path.fill === 'red')!.points;
    expect(tip![0]).toBeCloseTo(320 - 2 * 25.6 + 18 * 0.55);
  });

  it('labels coordinates along the edges, every square when zoomed in', () => {
    const { context, texts } = recordingContext();

    drawMap(context, scene(), 1);

    expect(texts).toContain('484');
    expect(texts).toContain('542');
    expect(texts).not.toContain('K54');
  });

  it('names only the continents of the area, and labels only coordinates inside it', () => {
    const { context, texts } = recordingContext();

    drawMap(
      context,
      scene({
        area: { x0: 300, y0: 300, x1: 700, y1: 700 },
        view: { x: 320 - 500 * 1.2, y: 230 - 500 * 1.2, k: 1.2 },
      }),
      1,
    );

    const continents = texts.filter((text) => text.startsWith('K')).sort();
    expect(continents).toEqual([
      'K33',
      'K34',
      'K35',
      'K36',
      'K43',
      'K44',
      'K45',
      'K46',
      'K53',
      'K54',
      'K55',
      'K56',
      'K63',
      'K64',
      'K65',
      'K66',
    ]);
    const numbers = texts.filter((text) => /^\d+$/.test(text)).map(Number);
    expect(numbers.every((value) => value >= 300 && value < 700)).toBe(true);
  });

  it('names the continents when zoomed far out, with coordinates further apart', () => {
    const { context, texts } = recordingContext();

    drawMap(context, scene({ view: { x: 320 - 500 * 2.5, y: 230 - 500 * 2.5, k: 2.5 } }), 1);

    expect(texts).toContain('K44');
    expect(texts).toContain('K55');
    // 2.5 px squares: a label every 20 squares keeps them 50 px apart.
    expect(
      texts.filter((text) => /^\d+$/.test(text)).every((text) => Number(text) % 20 === 0),
    ).toBe(true);
  });
});
