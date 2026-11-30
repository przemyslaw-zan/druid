import { afterEach, describe, expect, it } from 'vitest';
import { useTempDir } from '../../test/helpers';
import { MapMirror } from './map-mirror';

const tempDir = useTempDir();
const mirrors: MapMirror[] = [];
afterEach(async () => {
  await Promise.all(mirrors.splice(0).map((mirror) => mirror.stop()));
});

const T0 = Date.UTC(2026, 10, 27, 0, 17);

/** A world's three map files, served like the real world serves them. */
function fakeWorld() {
  const files: Record<string, { text: string; modified: number }> = {
    village: {
      text: '1,Wioska+A,481,540,7,100,0\n2,Wioska+barbarzy%C5%84ska,482,541,0,26,0\n',
      modified: T0,
    },
    player: { text: '7,Gracz_1,0,1,100,1\n', modified: T0 },
    ally: { text: '', modified: T0 },
  };
  const requests: string[] = [];
  let failing = false;
  const fetchFn: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? 'GET';
    requests.push(`${method} ${url}`);
    if (failing) return Promise.resolve(new Response('busy', { status: 503 }));
    const name = /\/map\/(\w+)\.txt$/.exec(url)?.[1] ?? '';
    const file = files[name];
    if (!file) return Promise.resolve(new Response('', { status: 404 }));
    const headers = { 'last-modified': new Date(file.modified).toUTCString() };
    return Promise.resolve(new Response(method === 'HEAD' ? null : file.text, { headers }));
  };
  return {
    files,
    requests,
    fetchFn,
    fail: (value: boolean) => (failing = value),
  };
}

function setup(worlds: string[] = ['pl236']) {
  const world = fakeWorld();
  let now = new Date(T0 + 60_000);
  const mirror = new MapMirror({
    dir: tempDir(),
    worlds: () => Promise.resolve(worlds),
    worldUrl: (id) => `https://${id}.test`,
    fetch: world.fetchFn,
    now: () => now,
  });
  mirrors.push(mirror);
  return { mirror, world, later: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

const downloads = (requests: string[]) => requests.filter((request) => request.startsWith('GET'));

describe('MapMirror', () => {
  it('downloads every file of a new world and reports what it has', async () => {
    const { mirror, world } = setup();

    await mirror.checkAll();

    expect(downloads(world.requests)).toHaveLength(3);
    expect(await mirror.status()).toEqual([
      {
        world: 'pl236',
        villages: 2,
        barbarianVillages: 1,
        players: 1,
        mapTime: new Date(T0).toISOString(),
        lastChanges: 2,
        checkedAt: new Date(T0 + 60_000).toISOString(),
        nextCheckAt: null,
      },
    ]);
  });

  it('only asks for the dates while the world has published nothing new', async () => {
    const { mirror, world } = setup();
    await mirror.checkAll();
    world.requests.length = 0;

    await mirror.checkAll();

    expect(world.requests.every((request) => request.startsWith('HEAD'))).toBe(true);
    expect(world.requests).toHaveLength(3);
  });

  it('downloads a file again once the world republishes it, adding history', async () => {
    const { mirror, world } = setup();
    await mirror.checkAll();
    world.files.village = {
      text: '1,Wioska+A,481,540,7,150,0\n2,Wioska+barbarzy%C5%84ska,482,541,0,26,0\n',
      modified: T0 + 3_600_000,
    };
    world.requests.length = 0;

    await mirror.checkAll();

    expect(downloads(world.requests)).toEqual(['GET https://pl236.test/map/village.txt']);
    expect(
      mirror
        .store('pl236')
        .village(1)
        ?.history.map((change) => change.points),
    ).toEqual([100, 150]);
    expect((await mirror.status())[0]?.lastChanges).toBe(1);
  });

  it('remembers a failed check for the UI and recovers on the next one', async () => {
    const { mirror, world } = setup();
    world.fail(true);

    await mirror.checkAll();
    const failed = (await mirror.status())[0];
    world.fail(false);
    await mirror.checkAll();

    expect(failed?.error).toMatchObject({
      key: 'errors.mapDownloadFailed',
      params: { world: 'pl236' },
    });
    expect((await mirror.status())[0]?.error).toBeUndefined();
    expect((await mirror.status())[0]?.villages).toBe(2);
  });

  it('mirrors each world once, and never one whose id is not a plain world id', async () => {
    const { mirror } = setup(['pl236', 'pl236', '../evil', 'PL1']);

    await mirror.checkAll();

    expect((await mirror.status()).map((status) => status.world)).toEqual(['pl236']);
    expect(await mirror.has('../evil')).toBe(false);
  });

  it('checks on its own after starting, and stops cleanly', async () => {
    const { mirror, world } = setup();

    mirror.start();
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    await mirror.stop();

    expect(downloads(world.requests)).toHaveLength(3);
  });
});
