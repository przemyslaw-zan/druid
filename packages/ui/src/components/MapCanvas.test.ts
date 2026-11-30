import { describe, expect, it } from 'vitest';
import { mapHeight, minScale, startScale } from './MapCanvas';

describe('the map frame', () => {
  it('starts with about 25 squares across, but never tiny or huge squares', () => {
    expect(startScale(640)).toBe(25.6);
    expect(startScale(200)).toBe(10);
    expect(startScale(1200)).toBe(32);
  });

  it('is about as tall as wide, within limits', () => {
    expect(mapHeight(640)).toBe(461);
    expect(mapHeight(300)).toBe(320);
    expect(mapHeight(1000)).toBe(560);
  });

  it('zooms out only until the whole area it may show fits', () => {
    const area = { x0: 300, y0: 300, x1: 700, y1: 700 };

    expect(minScale(640, 461, area)).toBeCloseTo(461 / 400);
    expect(minScale(400, 800, area)).toBe(1);
  });
});
