import { z } from 'zod';
import { WorldIdSchema } from './map';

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

/**
 * The account and world the UI shows, and whose farming its switch turns on and off. Kept
 * between launches of Druid.
 */
export const SelectionSchema = z.object({
  username: z.string().min(1),
  world: WorldIdSchema,
});
export type Selection = z.infer<typeof SelectionSchema>;

/** The selection last made; null before the first. */
export const SelectionResponseSchema = z.object({ selection: SelectionSchema.nullable() });
export type SelectionResponse = z.infer<typeof SelectionResponseSchema>;

/** An account in one of the worlds it plays. */
export interface AccountInWorld {
  account: Account;
  world: World;
}

/**
 * What the UI shows: the selection while its account still plays its world, otherwise the
 * selected account's first world, or the first account's that plays one; null when none do.
 */
export function resolveSelection(
  accounts: readonly Account[],
  selection: Selection | null,
): AccountInWorld | null {
  const playing = accounts.filter((account) => account.worlds.length > 0);
  const account =
    playing.find(
      (candidate) => selection && accountKey(candidate.username) === accountKey(selection.username),
    ) ?? playing[0];
  if (!account) return null;
  const world =
    account.worlds.find((candidate) => candidate.id === selection?.world) ?? account.worlds[0];
  return world ? { account, world } : null;
}
