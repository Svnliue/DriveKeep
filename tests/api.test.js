const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

function createMockDb(handlers = {}) {
  const queries = [];
  const clientQueries = [];

  const mockClient = {
    async query(sql, params = []) {
      clientQueries.push({ sql, params });
      if (handlers.clientQuery) {
        return handlers.clientQuery(sql, params);
      }
      return { rows: [] };
    },
    release() {
      mockClient.released = true;
    },
    released: false,
  };

  return {
    queries,
    clientQueries,
    mockClient,
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (handlers.query) {
        return handlers.query(sql, params);
      }
      return { rows: [] };
    },
    async getClient() {
      return mockClient;
    },
  };
}

async function withServer(db, fn) {
  const app = createApp({ db, env: { CORS_ORIGIN: '*' } });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('DriveKeep API security & static hosting', () => {
  let server;
  let baseUrl;

  before(async () => {
    const db = createMockDb({
      query: async (sql) => {
        if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
        return { rows: [] };
      },
    });
    const app = createApp({ db, env: { CORS_ORIGIN: '*' } });
    server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('serves public/index.html with Helmet security headers', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const html = await res.text();
    assert.match(html, /DriveKeep/);
  });

  it('does NOT expose backend source files, SQL schema, or package.json', async () => {
    for (const sensitivePath of ['/src/server.js', '/src/config/db.js', '/db/schema.sql', '/package.json', '/.env.example']) {
      const res = await fetch(`${baseUrl}${sensitivePath}`);
      assert.equal(res.status, 404, `Expected 404 for ${sensitivePath}`);
    }
  });

  it('returns 200 on /api/health when database responds', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.database, 'connected');
    assert.equal(typeof body.sseClients, 'number');
  });

  it('returns 404 JSON for unknown /api routes', async () => {
    const res = await fetch(`${baseUrl}/api/non-existent`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.ok(body.message);
  });
});

describe('Vehicles & Maintenance endpoints', () => {
  it('GET /api/araclar/konum returns vehicles', async () => {
    const db = createMockDb({
      query: async () => ({
        rows: [
          { arac_id: 1, model: 'Rüzgar', tur_adi: 'Scooter', batarya_seviyesi: '95.50', durum: 'bos', enlem: 40.655, boylam: 35.845 },
        ],
      }),
    });

    await withServer(db, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/araclar/konum`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.length, 1);
      assert.equal(data[0].model, 'Rüzgar');
    });
  });

  it('GET /api/araclar/yakin validates coordinates and passes lon/lat/limit to PostGIS query', async () => {
    const db = createMockDb({
      query: async () => ({
        rows: [{ arac_id: 1, model: 'Rüzgar', mesafe_metre: '120.50', enlem: 40.655, boylam: 35.845 }],
      }),
    });

    await withServer(db, async (baseUrl) => {
      const badRes = await fetch(`${baseUrl}/api/araclar/yakin?lat=999&lon=35.84`);
      assert.equal(badRes.status, 400);

      const badLimit = await fetch(`${baseUrl}/api/araclar/yakin?lat=40.65&lon=35.84&limit=50`);
      assert.equal(badLimit.status, 400);

      const okRes = await fetch(`${baseUrl}/api/araclar/yakin?lat=40.65&lon=35.84&limit=5`);
      assert.equal(okRes.status, 200);
      const rows = await okRes.json();
      assert.equal(rows.length, 1);
      assert.deepEqual(db.queries[0].params, [35.84, 40.65, 5]);
    });
  });

  it('GET /api/bakim/dusuk-batarya returns low-battery scooters without hardcoded tur_id', async () => {
    const db = createMockDb({
      query: async () => ({
        rows: [{ arac_id: 24, model: 'Vadi', batarya_seviyesi: '12.00' }],
      }),
    });

    await withServer(db, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/bakim/dusuk-batarya`);
      assert.equal(res.status, 200);
      const rows = await res.json();
      assert.equal(rows[0].arac_id, 24);
      assert.match(db.queries[0].sql, /tur_adi\s*=\s*'Scooter'/);
    });
  });
});

const { signToken } = require('../src/utils/auth');

const USER_TOKEN = signToken(
  { kullanici_id: 5, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@example.com', rol: 'user' },
  { CORS_ORIGIN: '*' }
);
const ADMIN_TOKEN = signToken(
  { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', rol: 'admin' },
  { CORS_ORIGIN: '*' }
);

describe('Rentals endpoints', () => {
  it('GET /api/kiralamalar/aktif and /gecmis format duration and price', async () => {
    const db = createMockDb({
      query: async (sql) => {
        if (sql.includes('aktif_kiralama_ozet')) {
          return {
            rows: [
              {
                kiralama_id: 10,
                kullanici_id: 5,
                arac_id: 2,
                kiralanan_arac: 'Gezgin',
                kiralayan_kullanici: 'Ayşe Yılmaz',
                surus_modu: 'Eko',
                sure_saniye: 125,
                tahmini_fiyat: '56.00',
              },
            ],
          };
        }
        return {
          rows: [
            {
              kiralama_id: 1,
              kullanici_id: 5,
              arac_id: 1,
              kiralanan_arac: 'Rüzgar',
              kiralayan_kullanici: 'Ayşe Yılmaz',
              surus_modu: 'Standart',
              sure_saniye: 900,
              toplam_ucret: '140.00',
              acilis_ucreti: '35.00',
              dakika_ucreti: '7.00',
            },
          ],
        };
      },
    });

    await withServer(db, async (baseUrl) => {
      const activeRes = await fetch(`${baseUrl}/api/kiralamalar/aktif`, {
        headers: { Authorization: `Bearer ${USER_TOKEN}` },
      });
      assert.equal(activeRes.status, 200);
      const active = await activeRes.json();
      assert.equal(active[0].sure_dakika, 3);
      assert.equal(active[0].tahmini_fiyat, '56.00 TL');

      const historyRes = await fetch(`${baseUrl}/api/kiralamalar/gecmis`, {
        headers: { Authorization: `Bearer ${USER_TOKEN}` },
      });
      assert.equal(historyRes.status, 200);
      const history = await historyRes.json();
      assert.equal(history[0].sure_dakika, 15);
      assert.equal(history[0].tahmini_fiyat, '140.00 TL');
    });
  });

  it('POST /api/kiralamalar/baslat returns 201 with kiralamaId and surusModu', async () => {
    const db = createMockDb({
      clientQuery: async (sql) => {
        if (sql.includes('CALL public.kiralama_baslat_proseduru')) {
          return { rows: [{ p_kiralama_id: '88' }] };
        }
        return { rows: [] };
      },
    });

    await withServer(db, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/kiralamalar/baslat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({
          aracId: 7,
          surusModu: 'Spor',
        }),
      });

      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.kiralamaId, 88);
      assert.equal(body.kullaniciId, 5);
      assert.equal(body.surusModu, 'Spor');
      assert.equal(db.mockClient.released, true);
    });
  });

  it('POST /api/kiralamalar/baslat maps stored procedure P0001 conflict to 409', async () => {
    const db = createMockDb({
      clientQuery: async (sql) => {
        if (sql.includes('CALL public.kiralama_baslat_proseduru')) {
          const err = new Error('Araç şu anda kiralanamaz (mevcut durum: kiralandi).');
          err.code = 'P0001';
          throw err;
        }
        return { rows: [] };
      },
    });

    await withServer(db, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/kiralamalar/baslat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ aracId: 2 }),
      });

      assert.equal(res.status, 409);
      const body = await res.json();
      assert.match(body.message, /kiralanamaz/);
      assert.ok(db.clientQueries.some((q) => q.sql === 'ROLLBACK'));
    });
  });

  it('POST /api/kiralamalar/bitir ends active rental atomically and rejects already ended rental with 409', async () => {
    let ended = false;
    const db = createMockDb({
      clientQuery: async (sql) => {
        if (sql.includes('SELECT kiralama_id, arac_id, kullanici_id, bitis_zamani')) {
          return {
            rows: [
              {
                kiralama_id: 5,
                arac_id: 2,
                kullanici_id: 5,
                bitis_zamani: ended ? '2026-06-05T10:15:00.000Z' : null,
              },
            ],
          };
        }
        if (sql.startsWith('UPDATE public.kiralama')) {
          if (ended) return { rows: [] };
          ended = true;
          return {
            rows: [
              {
                kiralama_id: 5,
                arac_id: 2,
                kullanici_id: 5,
                baslangic_zamani: '2026-06-05T10:00:00.000Z',
                bitis_zamani: '2026-06-05T10:15:00.000Z',
                toplam_ucret: '140.00',
              },
            ],
          };
        }
        return { rows: [] };
      },
    });

    await withServer(db, async (baseUrl) => {
      const first = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ kiralamaId: 5, aracId: 2 }),
      });
      assert.equal(first.status, 200);
      const body = await first.json();
      assert.equal(body.sureDakika, 15);
      assert.equal(body.toplamUcret, '140.00 TL');
      assert.ok(db.clientQueries.some((q) => q.sql === 'BEGIN'));
      assert.ok(db.clientQueries.some((q) => q.sql === 'COMMIT'));
      assert.equal(db.mockClient.released, true);

      const second = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ kiralamaId: 5, aracId: 2 }),
      });
      assert.equal(second.status, 409);
      assert.ok(db.clientQueries.some((q) => q.sql === 'ROLLBACK'));
    });
  });

  it('hides unexpected internal database error details on 500', async () => {
    const db = createMockDb({
      query: async () => {
        throw new Error('FATAL: password authentication failed for user "secret_user"');
      },
    });

    await withServer(db, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/araclar/konum`);
      assert.equal(res.status, 500);
      const body = await res.json();
      assert.equal(body.message, 'Sunucu hatası oluştu.');
      assert.doesNotMatch(body.message, /secret_user/);
    });
  });
});
