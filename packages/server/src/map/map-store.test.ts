import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { useTempDir } from '../../test/helpers';
import type { VillageRow } from './map-files';
import { MapStore } from './map-store';

const tempDir = useTempDir();
const stores: MapStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

function open(): MapStore {
  const store = new MapStore(path.join(tempDir(), 'worlds', 'pl236.sqlite'));
  stores.push(store);
  return store;
}

const HOUR = 3600;
const T0 = Date.UTC(2026, 10, 27, 0, 17) / 1000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

const village = (
  id: number,
  playerId: number,
  points: number,
  x = 480 + id,
  y = 540,
): VillageRow => ({
  id,
  name: playerId === 0 ? 'Wioska barbarzyńska' : `Wioska ${id}`,
  x,
  y,
  playerId,
  points,
});

describe('MapStore', () => {
  it('starts every village’s history with the first copy of the map', () => {
    const store = open();

    const result = store.applyVillages([village(1, 7, 100), village(2, 0, 26)], T0, T0 + 60);

    expect(result).toEqual({ changes: 2 });
    expect(store.village(1)?.history).toEqual([{ at: iso(T0), playerId: 7, points: 100 }]);
    expect(store.summary()).toMatchObject({
      villages: 2,
      barbarianVillages: 1,
      mapTime: T0,
      lastChanges: 2,
    });
  });

  it('records only villages whose owner or points changed', () => {
    const store = open();
    store.applyVillages([village(1, 7, 100), village(2, 0, 26), village(3, 8, 50)], T0, T0);

    const result = store.applyVillages(
      [village(1, 7, 120), village(2, 9, 26), village(3, 8, 50)],
      T0 + HOUR,
      T0 + HOUR,
    );

    expect(result).toEqual({ changes: 2 });
    expect(store.village(1)?.history.map((change) => change.points)).toEqual([100, 120]);
    expect(store.village(2)?.history.map((change) => change.playerId)).toEqual([0, 9]);
    expect(store.village(3)?.history).toHaveLength(1);
  });

  it('ignores a copy that is not newer than the latest one', () => {
    const store = open();
    store.applyVillages([village(1, 7, 100)], T0, T0);

    expect(store.applyVillages([village(1, 7, 999)], T0, T0 + 60)).toEqual({ changes: 0 });
    expect(store.applyVillages([village(1, 7, 999)], T0 - HOUR, T0 + 60)).toEqual({ changes: 0 });
    expect(store.village(1)?.village.points).toBe(100);
  });

  it('tells a village’s points as the map stood at a moment', () => {
    const store = open();
    store.applyVillages([village(1, 0, 83)], T0, T0);
    store.applyVillages([village(1, 0, 91)], T0 + HOUR, T0 + HOUR);
    const at = (seconds: number) => seconds * 1000;

    expect(store.pointsAt(1, at(T0 - 1))).toBeUndefined();
    expect(store.pointsAt(1, at(T0))).toBe(83);
    // Until the next copy of the map is published, the last one stands.
    expect(store.pointsAt(1, at(T0 + HOUR - 1))).toBe(83);
    expect(store.pointsAt(1, at(T0 + HOUR) + 500)).toBe(91);
    expect(store.pointsAt(2, at(T0 + HOUR))).toBeUndefined();
  });

  it('follows a new name without adding to the history', () => {
    const store = open();
    store.applyVillages([village(1, 7, 100)], T0, T0);

    store.applyVillages([{ ...village(1, 7, 100), name: 'Twierdza' }], T0 + HOUR, T0 + HOUR);

    expect(store.village(1)?.village.name).toBe('Twierdza');
    expect(store.village(1)?.history).toHaveLength(1);
  });

  it('serves a rectangle of the map with the owners and their tribes', () => {
    const store = open();
    store.applyVillages(
      [village(1, 7, 100, 481, 540), village(2, 0, 26, 482, 541), village(3, 8, 50, 499, 560)],
      T0,
      T0,
    );
    store.applyPlayers(
      [
        { id: 7, name: 'Gracz_1', allyId: 9, villages: 1, points: 100, rank: 5 },
        { id: 8, name: 'Daleko', allyId: 0, villages: 1, points: 50, rank: 9 },
      ],
      T0,
      T0,
    );
    store.applyAllies(
      [
        {
          id: 9,
          name: 'Synowie Chaosu',
          tag: 'SCH',
          members: 37,
          villages: 37,
          points: 1,
          rank: 1,
        },
      ],
      T0,
      T0,
    );

    const area = store.area(480, 538, 488, 546);

    expect(area.villages.map((v) => v.id)).toEqual([1, 2]);
    expect(area.players).toEqual([{ id: 7, name: 'Gracz_1', allyId: 9, villages: 1, points: 100 }]);
    expect(area.allies).toEqual([{ id: 9, name: 'Synowie Chaosu', tag: 'SCH' }]);
  });

  it('gives the whole world compactly, naming only players who own villages', () => {
    const store = open();
    store.applyVillages([village(1, 7, 100, 481, 540), village(2, 0, 26, 482, 541)], T0, T0);
    store.applyPlayers(
      [
        { id: 7, name: 'Gracz_1', allyId: 9, villages: 1, points: 100, rank: 5 },
        { id: 8, name: 'Bez wiosek', allyId: 9, villages: 0, points: 0, rank: 9 },
      ],
      T0,
      T0,
    );
    store.applyAllies(
      [{ id: 9, name: 'Synowie Chaosu', tag: 'SCH', members: 2, villages: 1, points: 1, rank: 1 }],
      T0,
      T0,
    );

    expect(store.worldMap()).toEqual({
      villages: [
        [1, 'Wioska 1', 481, 540, 7, 100],
        [2, 'Wioska barbarzyńska', 482, 541, 0, 26],
      ],
      players: [[7, 'Gracz_1', 9]],
      allies: [[9, 'SCH']],
    });
  });

  it('still names a former owner who has left the world', () => {
    const store = open();
    store.applyVillages([village(1, 7, 100)], T0, T0);
    store.applyPlayers(
      [{ id: 7, name: 'Odszedł', allyId: 0, villages: 1, points: 100, rank: 1 }],
      T0,
      T0,
    );
    store.applyVillages([village(1, 0, 100)], T0 + HOUR, T0 + HOUR);
    store.applyPlayers([], T0 + HOUR, T0 + HOUR);

    const details = store.village(1);

    expect(details?.history.map((change) => change.playerId)).toEqual([7, 0]);
    expect(details?.players.map((player) => player.name)).toEqual(['Odszedł']);
    expect(store.summary().players).toBe(0);
  });

  it('finds a player by name in any letter case, with their villages', () => {
    const store = open();
    store.applyVillages([village(1, 7, 100), village(2, 7, 30), village(3, 0, 26)], T0, T0);
    store.applyPlayers(
      [{ id: 7, name: 'Gracz_1', allyId: 0, villages: 2, points: 130, rank: 1 }],
      T0,
      T0,
    );

    expect(store.playerNamed('gracz_1')?.id).toBe(7);
    expect(store.villagesOf(7).map((v) => v.id)).toEqual([1, 2]);
    expect(store.playerNamed('nikt')).toBeUndefined();
  });

  it('keeps everything in its file between runs', () => {
    const file = path.join(tempDir(), 'worlds', 'pl236.sqlite');
    const first = new MapStore(file);
    first.applyVillages([village(1, 7, 100)], T0, T0);
    first.close();

    const again = new MapStore(file);
    stores.push(again);

    expect(again.lastModified('village')).toBe(T0);
    expect(again.village(1)?.village.points).toBe(100);
  });
});
