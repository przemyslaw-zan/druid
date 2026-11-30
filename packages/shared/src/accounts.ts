import { z } from 'zod';

/** A world the account plays, read from "Aktualne światy" after logging in. */
export const WorldSchema = z.object({
  /** From the world's link, e.g. "pl236" for /page/play/pl236. */
  id: z.string(),
  /** As the site shows it, e.g. "Świat 236". */
  name: z.string(),
});
export type World = z.infer<typeof WorldSchema>;

/**
 * A saved Plemiona account. The player logs in themselves; Druid keeps the browser profile
 * that holds the login, so later tasks start logged in. No password is stored anywhere.
 */
export const AccountSchema = z.object({
  /** The player name, as the site greets the player ("Witamy, <name>"). */
  username: z.string(),
  addedAt: z.iso.datetime(),
  worlds: z.array(WorldSchema),
  /** The account's browser profile: a folder name in data/profiles (a UUID, so it is safe). */
  profile: z.uuid(),
});
export type Account = z.infer<typeof AccountSchema>;

export const AccountListSchema = z.object({ accounts: z.array(AccountSchema) });
export type AccountList = z.infer<typeof AccountListSchema>;

/** Accounts are told apart by player name, ignoring letter case. */
export function accountKey(username: string): string {
  return username.trim().toLowerCase();
}
