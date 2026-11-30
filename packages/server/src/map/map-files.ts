// The public map files every Plemiona world publishes for tools, at
// https://<world>.plemiona.pl/map/<file>.txt: one line per village, player or tribe.
// No login is needed. The world rewrites them about once an hour.

export type MapFile = 'village' | 'player' | 'ally';
export const MAP_FILES: readonly MapFile[] = ['village', 'player', 'ally'];

export interface VillageRow {
  id: number;
  name: string;
  x: number;
  y: number;
  /** 0 for a barbarian village. */
  playerId: number;
  points: number;
}

export interface PlayerRow {
  id: number;
  name: string;
  /** 0 when the player is in no tribe. */
  allyId: number;
  villages: number;
  points: number;
  rank: number;
}

export interface AllyRow {
  id: number;
  name: string;
  tag: string;
  members: number;
  villages: number;
  points: number;
  rank: number;
}

/** id,name,x,y,player,points,bonus */
export function parseVillages(text: string): VillageRow[] {
  return rows(text, 6).map(([id, name, x, y, playerId, points]) => ({
    id: int(id),
    name: decodeName(name),
    x: int(x),
    y: int(y),
    playerId: int(playerId),
    points: int(points),
  }));
}

/** id,name,ally,villages,points,rank */
export function parsePlayers(text: string): PlayerRow[] {
  return rows(text, 6).map(([id, name, allyId, villages, points, rank]) => ({
    id: int(id),
    name: decodeName(name),
    allyId: int(allyId),
    villages: int(villages),
    points: int(points),
    rank: int(rank),
  }));
}

/** id,name,tag,members,villages,points,all_points,rank */
export function parseAllies(text: string): AllyRow[] {
  return rows(text, 8).map(([id, name, tag, members, villages, points, , rank]) => ({
    id: int(id),
    name: decodeName(name),
    tag: decodeName(tag),
    members: int(members),
    villages: int(villages),
    points: int(points),
    rank: int(rank),
  }));
}

/** Names are URL-encoded, with "+" for spaces. */
export function decodeName(raw: string | undefined): string {
  const text = (raw ?? '').replace(/\+/g, ' ');
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export function mapFileUrl(worldUrl: string, file: MapFile): string {
  return `${worldUrl.replace(/\/+$/, '')}/map/${file}.txt`;
}

/** The file's Last-Modified time in Unix seconds, without downloading it. */
export async function mapFileModifiedAt(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<number | undefined> {
  const response = await fetchFn(url, { method: 'HEAD', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return lastModified(response);
}

export async function downloadMapFile(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ text: string; modifiedAt: number | undefined }> {
  const response = await fetchFn(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return { text: await response.text(), modifiedAt: lastModified(response) };
}

function lastModified(response: Response): number | undefined {
  const header = response.headers.get('last-modified');
  const time = header ? Date.parse(header) : NaN;
  return Number.isFinite(time) ? Math.floor(time / 1000) : undefined;
}

/** Lines split on commas, skipping blank or truncated ones. */
function rows(text: string, minColumns: number): string[][] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(','))
    .filter((columns) => columns.length >= minColumns && /^\d+$/.test(columns[0] ?? ''));
}

function int(value: string | undefined): number {
  const number = Number.parseInt(value ?? '', 10);
  return Number.isFinite(number) ? number : 0;
}
