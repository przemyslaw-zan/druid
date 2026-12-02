import { describe, expect, it } from 'vitest';
import { defaultSettings, SettingsSchema } from './settings';

const FARMING = {
  scoutingWidth: 1,
  extraHours: 1,
  minimumHaul: 25,
  relicHunting: false,
};

describe('SettingsSchema', () => {
  it('uses Polish, and scouts 1 square beyond the villages farmed, by default', () => {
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

  it('refuses scouting wider than 30 squares beyond the farmed villages', () => {
    const farming = (values: object) => SettingsSchema.safeParse({ farming: values }).success;

    expect(farming({ scoutingWidth: 0 })).toBe(true);
    expect(farming({ scoutingWidth: 2.5 })).toBe(true);
    expect(farming({ scoutingWidth: 31 })).toBe(false);
    expect(farming({ scoutingWidth: -1 })).toBe(false);
  });

  it('drops settings it does not know: hiding the browser, standard parties, frontier duty', () => {
    const old = {
      headless: false,
      actionsPerRun: 5,
      farming: {
        standardParties: { slow: { spear: 10, sword: 5 }, fast: { light: 5 } },
        frontierWidth: 2,
        frontierScouts: 0,
        rescoutHours: 24,
      },
    };

    expect(SettingsSchema.parse(old)).toEqual({ language: 'pl', farming: FARMING });
  });
});
