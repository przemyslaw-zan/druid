import { z } from 'zod';
import { MessageSchema } from './message';

/** A world id as it appears in links, e.g. "pl236". Also used as a file name. */
export const WorldIdSchema = z.string().regex(/^[a-z0-9]{2,12}$/);

/** The state of a world's map mirror. Times are ISO strings. */
export const MapStatusSchema = z.object({
  world: WorldIdSchema,
  villages: z.int().nonnegative(),
  barbarianVillages: z.int().nonnegative(),
  players: z.int().nonnegative(),
  /** When the world published the village data Druid has (its Last-Modified). */
  mapTime: z.iso.datetime().nullable(),
  /** Villages that appeared, changed owner or changed points in the latest update. */
  lastChanges: z.int().nonnegative().nullable(),
  checkedAt: z.iso.datetime().nullable(),
  nextCheckAt: z.iso.datetime().nullable(),
  error: MessageSchema.optional(),
});
export type MapStatus = z.infer<typeof MapStatusSchema>;

export const MapOverviewSchema = z.object({ worlds: z.array(MapStatusSchema) });
export type MapOverview = z.infer<typeof MapOverviewSchema>;

export const MapVillageSchema = z.object({
  id: z.int(),
  name: z.string(),
  x: z.int(),
  y: z.int(),
  /** 0 for a barbarian village. */
  playerId: z.int(),
  points: z.int(),
});
export type MapVillage = z.infer<typeof MapVillageSchema>;

export const MapPlayerSchema = z.object({
  id: z.int(),
  name: z.string(),
  /** 0 when the player is in no tribe. */
  allyId: z.int(),
  villages: z.int(),
  points: z.int(),
});
export type MapPlayer = z.infer<typeof MapPlayerSchema>;

export const MapAllySchema = z.object({
  id: z.int(),
  name: z.string(),
  tag: z.string(),
});
export type MapAlly = z.infer<typeof MapAllySchema>;

/** The villages in a rectangle of the map, with their owners and their tribes. */
export const MapAreaSchema = z.object({
  villages: z.array(MapVillageSchema),
  players: z.array(MapPlayerSchema),
  allies: z.array(MapAllySchema),
});
export type MapArea = z.infer<typeof MapAreaSchema>;

/** One change of a village's owner or points, at the map time it was first seen. */
export const VillageChangeSchema = z.object({
  at: z.iso.datetime(),
  playerId: z.int(),
  points: z.int(),
});
export type VillageChange = z.infer<typeof VillageChangeSchema>;

export const VillageDetailsSchema = z.object({
  village: MapVillageSchema,
  history: z.array(VillageChangeSchema),
  /** Everyone who owned the village in its history. */
  players: z.array(MapPlayerSchema),
});
export type VillageDetails = z.infer<typeof VillageDetailsSchema>;

/** A saved account as the world's map knows it: its player and villages, if found yet. */
export const MapAccountSchema = z.object({
  username: z.string(),
  player: MapPlayerSchema.nullable(),
  villages: z.array(MapVillageSchema),
});
export type MapAccount = z.infer<typeof MapAccountSchema>;

export const MapAccountsSchema = z.object({ accounts: z.array(MapAccountSchema) });
export type MapAccounts = z.infer<typeof MapAccountsSchema>;

/**
 * A whole world's map, compact (arrays instead of objects) because it holds every village:
 * the map view loads it once, then pans and zooms over it without asking again.
 */
export const WorldMapSchema = z.object({
  /** [id, name, x, y, playerId (0 for a barbarian village), points] */
  villages: z.array(z.tuple([z.int(), z.string(), z.int(), z.int(), z.int(), z.int()])),
  /** [id, name, allyId] of every player who owns a village. */
  players: z.array(z.tuple([z.int(), z.string(), z.int()])),
  /** [id, tag] of their tribes. */
  allies: z.array(z.tuple([z.int(), z.string()])),
});
export type WorldMap = z.infer<typeof WorldMapSchema>;
