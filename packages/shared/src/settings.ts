import { z } from 'zod';
import { DEFAULT_LANGUAGE, LANGUAGES, translationKey } from './i18n';

// Frontier duty (the user's design, 2026-11-29): scouts go alone to farmable villages Druid
// has had no news of for a while or ever, around (and among) the villages it farms
// regularly, so it learns where farming further out would pay. Raids only go where there
// is news; the scouts left over go with them, to the villages seen longest ago first.
// An older "standardParties" setting, for raids on villages nothing was known about, is
// dropped on load.
export const FarmingSettingsSchema = z.object({
  /**
   * How far beyond the villages farmed regularly frontier duty reaches, in squares. With 3,
   * where those reach 6 squares, the frontier is 36 villages and a scout is back in under
   * 2 hours 45 minutes.
   */
  frontierWidth: z
    .number()
    .min(0, translationKey('validation.invalid'))
    .max(30, translationKey('validation.invalid'))
    .default(3),
  /** How many scouts may be out on frontier duty at once; the rest go with raids. */
  frontierScouts: z
    .int()
    .min(0, translationKey('validation.invalid'))
    .max(1_000, translationKey('validation.invalid'))
    .default(4),
  /** After how many hours without news a village on the frontier is looked at again. */
  rescoutHours: z
    .number()
    .min(1, translationKey('validation.invalid'))
    .max(24 * 14, translationKey('validation.invalid'))
    .default(24),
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
