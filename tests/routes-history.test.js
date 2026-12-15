const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

async function withServer(db, fn) {
  const app = createApp({ db, env: { CORS_ORIGIN: '*' } });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('Vehicle GPS Route History endpoint (/api/araclar/:id/rota)', () => {
  it('validates vehicle ID and limit parameters', async () => {
    const db = { async query() { return { rows: [] }; } };
    await withServer(db, async (baseUrl) => {
      const badId = await fetch(`${baseUrl}/api/araclar/abc/rota`);
      assert.equal(badId.status, 400);

      const badLimit = await fetch(`${baseUrl}/api/araclar/2/rota?limit=999`);
      assert.equal(badLimit.status, 400);
    });
  });

  it('returns chronological GPS coordinates for map polyline rendering', async () => {
    const db = {
      async query(sql, params) {
        assert.equal(params[0], 2);
        assert.equal(params[1], 25);
        return {
          rows: [
            { enlem: 40.6542, boylam: 35.8365, zaman_damgasi: '2026-06-05T10:00:00.000Z' },
            { enlem: 40.6569, boylam: 35.8402, zaman_damgasi: '2026-06-05T10:05:00.000Z' },
            { enlem: 40.658, boylam: 35.842, zaman_damgasi: '2026-06-05T10:10:00.000Z' },
          ],
        };
      },
    };

    await withServer(db, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/araclar/2/rota?limit=25`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.aracId, 2);
      assert.equal(body.points.length, 3);
      assert.equal(body.points[0].lat, 40.6542);
      assert.equal(body.points[2].lon, 35.842);
    });
  });
});
