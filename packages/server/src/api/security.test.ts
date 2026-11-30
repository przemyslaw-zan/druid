import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { isLoopbackUrl, localOnly } from './security';

function guardedApp() {
  const app = new Hono();
  app.use(localOnly());
  app.get('/ping', (c) => c.text('pong'));
  app.post('/ping', (c) => c.text('pong'));
  return app;
}

describe('isLoopbackUrl', () => {
  it.each(['http://127.0.0.1:4000/api', 'http://localhost:5173', 'http://[::1]:4000/'])(
    'accepts %s',
    (url) => {
      expect(isLoopbackUrl(url)).toBe(true);
    },
  );

  it.each(['http://127.0.0.1.attacker.example/', 'https://example.com', 'null', ''])(
    'rejects %j',
    (url) => {
      expect(isLoopbackUrl(url)).toBe(false);
    },
  );
});

describe('localOnly', () => {
  it('lets through requests addressed to this machine', async () => {
    const response = await guardedApp().request('http://127.0.0.1:4000/ping');

    expect(response.status).toBe(200);
  });

  it('blocks requests for another host name (DNS rebinding)', async () => {
    const response = await guardedApp().request('http://rebound.attacker.example:4000/ping');

    expect(response.status).toBe(403);
  });

  it('blocks state-changing requests sent by other websites', async () => {
    const response = await guardedApp().request('http://127.0.0.1:4000/ping', {
      method: 'POST',
      headers: { origin: 'https://attacker.example' },
    });

    expect(response.status).toBe(403);
  });

  it('allows state-changing requests from local pages and local programs', async () => {
    const app = guardedApp();
    const fromUi = await app.request('http://127.0.0.1:4000/ping', {
      method: 'POST',
      headers: { origin: 'http://127.0.0.1:5173' },
    });
    const fromScript = await app.request('http://127.0.0.1:4000/ping', { method: 'POST' });

    expect(fromUi.status).toBe(200);
    expect(fromScript.status).toBe(200);
  });
});
