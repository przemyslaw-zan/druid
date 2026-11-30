import { describe, expect, it } from 'vitest';
import { carryCapacity, ReportSchema } from './game';

const CONFIG = {
  speed: 1,
  unitSpeed: 1,
  church: true,
  relics: false,
  attackRatio: null,
  fakeLimit: 0,
  units: [
    { id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 },
    { id: 'sword', speed: 22, carry: 15, attack: 25, pop: 1 },
    { id: 'spy', speed: 9, carry: 0, attack: 0, pop: 2 },
    { id: 'knight', speed: 10, carry: 100, attack: 150, pop: 10 },
  ],
};

describe('carryCapacity', () => {
  it('adds up what the units carry, scouts nothing', () => {
    expect(carryCapacity({ spear: 10, sword: 5, spy: 1 }, CONFIG)).toBe(325);
    expect(carryCapacity({ knight: 1, archer: 3 }, CONFIG)).toBe(100);
    expect(carryCapacity({}, CONFIG)).toBe(0);
  });
});

describe('ReportSchema', () => {
  const report = {
    id: 286494,
    at: '2026-11-27T13:46:09.035Z',
    from: { id: 377, name: 'Warschau', x: 484, y: 542 },
    target: { id: 602, name: 'Wioska barbarzyńska', x: 482, y: 541 },
    targetPlayerId: 0,
    sent: { spear: 18 },
    lost: {},
    defender: null,
    loot: { resources: { wood: 4, stone: 24, iron: 24 }, carried: 52, capacity: 450 },
    spy: null,
  };

  it('accepts a report without spying, which leaves what is left unknown', () => {
    expect(ReportSchema.parse(report).spy).toBeNull();
  });

  it('refuses negative amounts', () => {
    const negative = { ...report, loot: { ...report.loot, carried: -1 } };

    expect(ReportSchema.safeParse(negative).success).toBe(false);
  });
});
