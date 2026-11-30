import { describe, expect, it } from 'vitest';
import { defaultSettings, SettingsSchema } from './settings';

const FARMING = {
  frontierWidth: 3,
  frontierScouts: 4,
  rescoutHours: 24,
  extraHours: 1,
  minimumHaul: 25,
  relicHunting: false,
};

describe('SettingsSchema', () => {
  it('uses Polish, and scouts 3 squares beyond the villages farmed, by default', () => {
    expect(defaultSettings()).toEqual({ language: 'pl', farming: FARMING });
  });

  it('fills in what is missing, inside the farming settings too', () => {
    expect(SettingsSchema.parse({ farming: { minimumHaul: 50 } })).toEqual({
      language: 'pl',
      farming: { ...FARMING, minimumHaul: 50 },
    });
  });

  it('only accepts languages that have a translation file', () => {
    expect(SettingsSchema.safeParse({ language: 'xx' }).success).toBe(false);
  });

  it('refuses a minimum haul below 1 and an extra time that isn’t a few hours', () => {
    expect(SettingsSchema.safeParse({ farming: { minimumHaul: 0 } }).success).toBe(false);
    expect(SettingsSchema.safeParse({ farming: { extraHours: -1 } }).success).toBe(false);
    expect(SettingsSchema.safeParse({ farming: { extraHours: 25 } }).success).toBe(false);
  });

  it('refuses a frontier wider than 30 squares, part of a scout, and a look again within the hour', () => {
    const farming = (values: object) => SettingsSchema.safeParse({ farming: values }).success;

    expect(farming({ frontierWidth: 0, frontierScouts: 0, rescoutHours: 1 })).toBe(true);
    expect(farming({ frontierWidth: 31 })).toBe(false);
    expect(farming({ frontierWidth: -1 })).toBe(false);
    expect(farming({ frontierScouts: 1.5 })).toBe(false);
    expect(farming({ rescoutHours: 0.5 })).toBe(false);
  });

  it('drops settings it does not know: hiding the browser, and the standard parties of old', () => {
    const old = {
      headless: false,
      actionsPerRun: 5,
      farming: { standardParties: { slow: { spear: 10, sword: 5 }, fast: { light: 5 } } },
    };

    expect(SettingsSchema.parse(old)).toEqual({ language: 'pl', farming: FARMING });
  });
});
