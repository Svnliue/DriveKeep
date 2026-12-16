const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createRealtimeHub } = require('../src/services/realtimeHub');

describe('Rate limiting & SSE connection caps', () => {
  it('blocks excessive /api/auth/login attempts with HTTP 429 and Retry-After header', async () => {
    const mockDb = {
      async query() {
        return { rows: [] };
      },
    };
    const app = createApp({
      db: mockDb,
      env: {
        CORS_ORIGIN: '*',
        AUTH_RATE_LIMIT_MAX: '2',
        AUTH_RATE_LIMIT_WINDOW_MS: '60000',
      },
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const r1 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eposta: 'nobody@mail.com', sifre: 'wrong123' }),
      });
      assert.equal(r1.status, 401);
      assert.equal(r1.headers.get('x-ratelimit-limit'), '2');
      assert.equal(r1.headers.get('x-ratelimit-remaining'), '1');

      const r2 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eposta: 'nobody@mail.com', sifre: 'wrong123' }),
      });
      assert.equal(r2.status, 401);

      const r3 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eposta: 'nobody@mail.com', sifre: 'wrong123' }),
      });
      assert.equal(r3.status, 429);
      assert.ok(Number(r3.headers.get('retry-after')) >= 1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('rejects SSE connections exceeding per-IP cap with HTTP 429', async () => {
    const hub = createRealtimeHub({ maxClients: 5, maxClientsPerIp: 1 });
    const app = createApp({
      db: { async query() { return { rows: [] }; } },
      env: { CORS_ORIGIN: '*' },
      realtimeHub: hub,
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const ac = new AbortController();
    try {
      const first = await fetch(`${baseUrl}/api/stream`, { signal: ac.signal });
      assert.equal(first.status, 200);

      const second = await fetch(`${baseUrl}/api/stream`);
      assert.equal(second.status, 429);
    } finally {
      ac.abort();
      hub.closeAll();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
