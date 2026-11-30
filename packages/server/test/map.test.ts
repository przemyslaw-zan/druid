import { MapOverviewSchema, WorldMapSchema } from '@druid/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_MAP } from './fake-plemiona';
import { startHarness, type Harness } from './harness';

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const PLAYER = {
  username: 'Gracz_1',
  password: 'tajne',
  worlds: [{ id: 'pl236', name: 'Świat 236' }],
};

describe('the map mirror', () => {
  it('mirrors the map of the world an added account plays', async () => {
    harness = await startHarness([PLAYER]);
    await harness.addAccount(PLAYER);

    await harness.app.mirror.checkAll();

    const overview = MapOverviewSchema.parse(await (await harness.request('/api/map')).json());
    expect(overview.worlds).toEqual([
      expect.objectContaining({
        world: 'pl236',
        villages: 2,
        barbarianVillages: 1,
        players: 1,
        mapTime: FAKE_MAP.published.toISOString(),
      }),
    ]);
    expect(overview.worlds[0]?.error).toBeUndefined();

    const world = WorldMapSchema.parse(
      await (await harness.request('/api/map/pl236/villages')).json(),
    );
    expect(world.villages.map(([, , x, y, playerId]) => [x, y, playerId])).toEqual([
      [484, 542, 7],
      [483, 542, 0],
    ]);
    expect(world.players).toEqual([[7, 'Gracz_1', 0]]);
  });
});
