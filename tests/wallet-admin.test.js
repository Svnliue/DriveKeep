const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-jwt-secret-key-at-least-32-chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@example.com', rol: 'user' },
  TEST_ENV
);
const ADMIN_TOKEN = signToken(
  { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', rol: 'admin' },
  TEST_ENV
);

async function withServer(db, fn) {
  const app = createApp({ db, env: TEST_ENV });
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

describe('Virtual Wallet endpoints (/api/cuzdan)', () => {
  it('GET /api/cuzdan returns balance and transactions for authenticated user', async () => {
    const db = {
      async query(sql) {
        if (sql.includes('SELECT bakiye')) return { rows: [{ bakiye: '160.00' }] };
        if (sql.includes('FROM public.cuzdan_islemleri')) {
          return {
            rows: [
              { islem_id: 1, kiralama_id: null, islem_tipi: 'yukleme', tutar: '300.00', aciklama: 'Hoş geldin' },
            ],
          };
        }
        return { rows: [] };
      },
    };

    await withServer(db, async (baseUrl) => {
      const unauth = await fetch(`${baseUrl}/api/cuzdan`);
      assert.equal(unauth.status, 401);

      const res = await fetch(`${baseUrl}/api/cuzdan`, {
        headers: { Authorization: `Bearer ${USER_TOKEN}` },
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.bakiye, 160);
      assert.equal(data.bakiye_tl, '160.00 TL');
      assert.equal(data.islemler.length, 1);
    });
  });

  it('POST /api/cuzdan/yukle validates amount and adds balance atomically', async () => {
    const queries = [];
    const mockClient = {
      async query(sql, params) {
        queries.push({ sql, params });
        if (sql.includes('UPDATE public.kullanici')) return { rows: [{ bakiye: '260.00' }] };
        if (sql.includes('INSERT INTO public.cuzdan_islemleri')) {
          return { rows: [{ islem_id: 9, islem_tipi: 'yukleme', tutar: '100.00', aciklama: 'Yükleme' }] };
        }
        return { rows: [] };
      },
      release() {},
    };
    const db = {
      async query() {
        return { rows: [] };
      },
      async getClient() {
        return mockClient;
      },
    };

    await withServer(db, async (baseUrl) => {
      const tooLow = await fetch(`${baseUrl}/api/cuzdan/yukle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
        body: JSON.stringify({ tutar: 5 }),
      });
      assert.equal(tooLow.status, 400);

      const ok = await fetch(`${baseUrl}/api/cuzdan/yukle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
        body: JSON.stringify({ tutar: 100 }),
      });
      assert.equal(ok.status, 201);
      const body = await ok.json();
      assert.equal(body.bakiye, 260);
      assert.ok(queries.some((q) => q.sql === 'COMMIT'));
    });
  });

  it('POST /api/kiralamalar/bitir deducts fee from wallet and logs kiralama_odeme', async () => {
    const queries = [];
    const db = {
      async query(sql, params) {
        queries.push({ sql, params });
        if (sql.includes('SELECT kiralama_id, arac_id, kullanici_id, bitis_zamani')) {
          return { rows: [{ kiralama_id: 10, arac_id: 2, kullanici_id: 1, bitis_zamani: null }] };
        }
        if (sql.startsWith('UPDATE public.kiralama')) {
          return {
            rows: [
              {
                kiralama_id: 10,
                arac_id: 2,
                kullanici_id: 1,
                baslangic_zamani: '2026-06-05T10:00:00.000Z',
                bitis_zamani: '2026-06-05T10:10:00.000Z',
                toplam_ucret: '105.00',
              },
            ],
          };
        }
        if (sql.includes('UPDATE public.kullanici')) {
          return { rows: [{ bakiye: '55.00' }] };
        }
        return { rows: [] };
      },
    };

    await withServer(db, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
        body: JSON.stringify({ kiralamaId: 10, aracId: 2 }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.toplamUcret, '105.00 TL');
      assert.equal(body.kalanBakiye, '55.00 TL');
      assert.ok(queries.some((q) => q.sql.includes('INSERT INTO public.cuzdan_islemleri')));
    });
  });
});

describe('Admin Fleet Management endpoints (/api/admin)', () => {
  it('blocks non-admin users with 403 and allows admin KPI summary', async () => {
    const db = {
      async query(sql) {
        if (sql.includes('FROM public.arac')) {
          return {
            rows: [{ toplam_arac: 25, musait_arac: 19, kiradaki_arac: 3, bakimdaki_arac: 3, dusuk_batarya_arac: 3 }],
          };
        }
        return {
          rows: [{ aktif_kiralama: 3, tamamlanan_kiralama: 4, toplam_gelir: '700.00' }],
        };
      },
    };

    await withServer(db, async (baseUrl) => {
      const forbidden = await fetch(`${baseUrl}/api/admin/ozet`, {
        headers: { Authorization: `Bearer ${USER_TOKEN}` },
      });
      assert.equal(forbidden.status, 403);

      const ok = await fetch(`${baseUrl}/api/admin/ozet`, {
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.equal(body.toplam_arac, 25);
      assert.equal(body.toplam_gelir_tl, '700.00 TL');
    });
  });

  it('adds a new vehicle, toggles maintenance status, and recharges scooter', async () => {
    const mockClient = {
      async query(sql) {
        if (sql.includes('INSERT INTO public.arac')) {
          return {
            rows: [{ arac_id: 26, tur_id: 1, fiyat_model_id: 1, model: 'Yıldırım Pro', durum: 'bos', batarya_seviyesi: '100.00' }],
          };
        }
        return { rows: [] };
      },
      release() {},
    };

    const db = {
      async getClient() {
        return mockClient;
      },
      async query(sql, params) {
        if (sql.includes('SELECT arac_id, durum FROM public.arac')) {
          return { rows: [{ arac_id: Number(params[0]), durum: params[0] === 2 ? 'kiralandi' : 'bos' }] };
        }
        if (sql.includes('UPDATE public.arac SET durum')) {
          return { rows: [{ arac_id: 26, model: 'Yıldırım Pro', durum: 'bakim', batarya_seviyesi: '100.00' }] };
        }
        if (sql.includes('JOIN public.aracturu AT ON A.tur_id = AT.tur_id')) {
          return { rows: [{ arac_id: 6, model: 'Elektrik', durum: 'bos', tur_adi: 'Scooter' }] };
        }
        if (sql.includes('UPDATE public.arac SET batarya_seviyesi')) {
          return { rows: [{ arac_id: 6, model: 'Elektrik', durum: 'bos', batarya_seviyesi: '100.00' }] };
        }
        return { rows: [] };
      },
    };

    await withServer(db, async (baseUrl) => {
      // Create new vehicle
      const created = await fetch(`${baseUrl}/api/admin/araclar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ model: 'Yıldırım Pro', turId: 1, bataryaSeviyesi: 100, lat: 40.6525, lon: 35.841 }),
      });
      assert.equal(created.status, 201);
      const createdBody = await created.json();
      assert.equal(createdBody.arac.arac_id, 26);

      // Cannot change status of rented vehicle -> 409
      const conflict = await fetch(`${baseUrl}/api/admin/araclar/2/durum`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ durum: 'bakim' }),
      });
      assert.equal(conflict.status, 409);

      // Move available vehicle to maintenance -> 200
      const maint = await fetch(`${baseUrl}/api/admin/araclar/26/durum`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ durum: 'bakim' }),
      });
      assert.equal(maint.status, 200);

      // Charge scooter to 100%
      const charged = await fetch(`${baseUrl}/api/admin/araclar/6/sarj`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ bataryaSeviyesi: 100 }),
      });
      assert.equal(charged.status, 200);
      const chargedBody = await charged.json();
      assert.equal(chargedBody.arac.batarya_seviyesi, '100.00');
    });
  });
});
