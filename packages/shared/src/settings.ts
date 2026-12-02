import { z } from 'zod';
import { DEFAULT_LANGUAGE, LANGUAGES, translationKey } from './i18n';

// Scouting (the user's design, 2026-12-02): scouts never ride with raids; each goes alone,
// to keep the targets' buildings up to date. A village's points come from its buildings
// alone, so a target whose points changed since a scout last saw them (a building added,
// or knocked down) gets a scout, as does one no scout has seen: within the reach of the
// villages farmed regularly and the width beyond, nearest first. Until it has reported, no
// raid goes there: any change could be a wall. Raids follow the scouts, never the other
// way round. Older "frontierWidth", "frontierScouts", "rescoutHours" and "standardParties"
// settings are dropped on load.
export const FarmingSettingsSchema = z.object({
  /**
   * How far beyond the villages farmed regularly (raided at least twice in a day) scouts
   * keep the buildings up to date, in squares.
   */
  scoutingWidth: z
    .number()
    .min(0, translationKey('validation.invalid'))
    .max(30, translationKey('validation.invalid'))
    .default(1),
  /**
   * Added to the hours an attack is away when villages are ranked, so a very close village
   * doesn't win by distance alone.
   */
  extraHours: z
    .number()
    .min(0, translationKey('validation.invalid'))
    .max(24, translationKey('validation.invalid'))
    .default(1),
  /** The smallest haul worth an attack. */
  minimumHaul: z
    .int()
    .min(1, translationKey('validation.invalid'))
    .max(100_000, translationKey('validation.invalid'))
    .default(25),
  /**
   * Relic hunting (the user's choice, 2026-11-30), on worlds with relics: only a battle in
   * which at least 5% of the village's population fought may find one, at most 2 a day. While
   * fewer are found today, one attack at a time is made that big.
   */
  relicHunting: z.boolean().default(false),
});
export type FarmingSettings = z.output<typeof FarmingSettingsSchema>;

// The browser is always visible: each account's window stays open for the player to play
// in and to solve the game's bot check in (an older "headless" setting is dropped on load).
export const SettingsSchema = z.object({
  language: z.enum(LANGUAGES).default(DEFAULT_LANGUAGE),
  farming: FarmingSettingsSchema.prefault({}),
});

export type Settings = z.output<typeof SettingsSchema>;

export function defaultSettings(): Settings {
  return SettingsSchema.parse({});
}
