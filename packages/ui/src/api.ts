import {
  AccountListSchema,
  ApiErrorBodySchema,
  FarmingSchema,
  FarmStatsSchema,
  GamePlanSchema,
  GameWorldSchema,
  MapAccountsSchema,
  MapOverviewSchema,
  message,
  RunStatusSchema,
  SelectionResponseSchema,
  SettingsSchema,
  StartRunResponseSchema,
  UnitLimitsRequestSchema,
  VillageDetailsSchema,
  VillageReportsSchema,
  WhitelistSchema,
  WorldMapSchema,
  type ApiIssue,
  type FarmMode,
  type Message,
  type Selection,
  type Settings,
  type Translator,
  type UnitLimits,
} from '@druid/shared';
import type { z } from 'zod';

/** An error answer from the API, with the server's message for the user. */
export class ApiError extends Error {
  override name = 'ApiError';

  constructor(
    readonly status: number,
    readonly userMessage: Message,
    readonly issues: ApiIssue[] = [],
  ) {
    super(`${status} ${userMessage.key}`);
  }
}

/** Calls the local API and checks the answer with the shared schema. */
async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, message('api.unreachable'));
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = ApiErrorBodySchema.safeParse(body);
    throw error.success
      ? new ApiError(response.status, error.data.error, error.data.issues)
      : new ApiError(response.status, message('api.serverError'));
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(response.status, message('api.badResponse'));
  return parsed.data;
}

function sendJson(method: string, body: unknown): RequestInit {
  return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

export const api = {
  getSettings: () => request('/settings', SettingsSchema),
  saveSettings: (settings: Settings) =>
    request('/settings', SettingsSchema, sendJson('PUT', settings)),
  getAccounts: () => request('/accounts', AccountListSchema).then((list) => list.accounts),
  /** The account and world shown last; null before the first choice. */
  getSelection: () =>
    request('/selection', SelectionResponseSchema).then((answer) => answer.selection),
  saveSelection: (selection: Selection) =>
    request('/selection', SelectionResponseSchema, sendJson('PUT', selection)).then(
      (answer) => answer.selection,
    ),
  /** Opens a login window; the account is saved once the player has logged in there. */
  addAccount: () => request('/accounts', StartRunResponseSchema, { method: 'POST' }),
  stopRun: () => request('/run/stop', RunStatusSchema, { method: 'POST' }),
  getMap: () => request('/map', MapOverviewSchema).then((overview) => overview.worlds),
  /** Every village of the world, compactly: the map view loads it once. */
  getWorldMap: (world: string) => request(`/map/${world}/villages`, WorldMapSchema),
  getMapAccounts: (world: string) =>
    request(`/map/${world}/accounts`, MapAccountsSchema).then((list) => list.accounts),
  getVillage: (world: string, id: number) =>
    request(`/map/${world}/villages/${id}`, VillageDetailsSchema),
  /** What Druid last read in the world's game, for each account that plays it. */
  getGame: (world: string) => request(`/game/${world}`, GameWorldSchema),
  /** Starts a run that reads the game on the account; nothing is sent in the game. */
  readGame: (world: string, username: string) =>
    request(`/game/${world}/read`, StartRunResponseSchema, sendJson('POST', { username })),
  /** A village's reports, what each was predicted to find, and what it holds now. */
  getVillageReports: (world: string, id: number) =>
    request(`/game/${world}/villages/${id}/reports`, VillageReportsSchema),
  /** Where each account's units would go now. */
  getPlan: (world: string) => request(`/game/${world}/plan`, GamePlanSchema),
  addToWhitelist: (world: string, name: string) =>
    request(`/game/${world}/whitelist`, WhitelistSchema, sendJson('POST', { name })),
  removeFromWhitelist: (world: string, playerId: number) =>
    request(`/game/${world}/whitelist/${playerId}`, WhitelistSchema, { method: 'DELETE' }),
  /** Each account's farming loop and its latest attacks. */
  getFarming: (world: string) => request(`/game/${world}/farming`, FarmingSchema),
  /** Turns an account's farming loop on for real, or off (the API also takes a dry run). */
  setFarmMode: (world: string, username: string, mode: FarmMode) =>
    request(`/game/${world}/farming`, FarmingSchema, sendJson('PUT', { username, mode })),
  /** How well each account's farming loop did, day by day. */
  getFarmStats: (world: string) => request(`/game/${world}/stats`, FarmStatsSchema),
  /** How many of each unit the village may have out farming; a unit left out: all. */
  setUnitLimits: (world: string, villageId: number, limits: UnitLimits) =>
    request(
      `/game/${world}/villages/${villageId}/limits`,
      UnitLimitsRequestSchema,
      sendJson('PUT', { limits }),
    ),
};

/** What to tell the user about a failed request. */
export function errorText(error: unknown, i18n: Translator): string {
  return error instanceof ApiError ? i18n.message(error.userMessage) : i18n.t('api.serverError');
}
