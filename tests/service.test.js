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

describe('Admin Service & Maintenance Center (/api/admin/servis)', () => {
  it('blocks non-admin users with 403 and lists teams & tickets for admin', async () => {
    const db = {
      async query(sql) {
        if (sql.includes('FROM public.servis_ekipleri')) {
          return {
            rows: [
              {
                ekip_id: 1,
                ekip_adi: 'Amasya Merkez Mekanik Servis',
                uzmanlik: 'Fren ve lastik',
                sorumlu_ad: 'Kemal Aydın',
                telefon: '+90 358 212 00 10',
                eposta: 'mekanik@drivekeep.local',
              },
            ],
          };
        }
        return {
          rows: [
            {
              talep_id: 1,
              arac_id: 4,
              arac_model: 'ÇakılB',
              arac_turu: 'Bisiklet',
              ariza_tipi: 'fren',
              oncelik: 'kritik',
              durum: 'serviste',
            },
          ],
        };
      },
    };

    await withServer(db, async (baseUrl) => {
      const forbidden = await fetch(`${baseUrl}/api/admin/servis`, {
        headers: { Authorization: `Bearer ${USER_TOKEN}` },
      });
      assert.equal(forbidden.status, 403);

      const ok = await fetch(`${baseUrl}/api/admin/servis`, {
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.equal(body.ekipler.length, 1);
      assert.equal(body.talepler.length, 1);
    });
  });

  it('creates a service ticket, blocks rented vehicles with 409, and releases vehicle on completion', async () => {
    const queries = [];
    const mockClient = {
      async query(sql, params) {
        queries.push({ sql, params });
        if (sql.includes('SELECT arac_id, model, durum FROM public.arac')) {
          return { rows: [{ arac_id: params[0], model: 'Elektrik', durum: params[0] === 2 ? 'kiralandi' : 'bos' }] };
        }
        if (sql.includes('INSERT INTO public.servis_talepleri')) {
          return {
            rows: [{ talep_id: 12, arac_id: 6, ekip_id: 2, ariza_tipi: 'batarya', oncelik: 'kritik', durum: 'acik' }],
          };
        }
        if (sql.includes('FROM public.servis_talepleri ST')) {
          return { rows: [{ talep_id: 12, arac_id: 6, durum: 'acik', model: 'Elektrik', tur_adi: 'Scooter' }] };
        }
        if (sql.includes('UPDATE public.servis_talepleri')) {
          return { rows: [{ talep_id: 12, arac_id: 6, durum: 'tamamlandi' }] };
        }
        if (sql.includes('SELECT COUNT(*)::INTEGER AS cnt')) {
          return { rows: [{ cnt: 0 }] };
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
      // Cannot open ticket for rented vehicle
      const conflict = await fetch(`${baseUrl}/api/admin/servis/talepler`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ aracId: 2, ekipId: 2, arizaTipi: 'batarya', oncelik: 'kritik' }),
      });
      assert.equal(conflict.status, 409);

      // Open ticket for available vehicle -> 201 and sets durum='bakim'
      const created = await fetch(`${baseUrl}/api/admin/servis/talepler`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({
          aracId: 6,
          ekipId: 2,
          arizaTipi: 'batarya',
          oncelik: 'kritik',
          aciklama: 'Batarya hızlı düşüyor',
        }),
      });
      assert.equal(created.status, 201);
      assert.ok(queries.some((q) => q.sql.includes("SET durum = 'bakim'")));

      // Complete ticket with sarjEt: true -> releases vehicle to 'bos' & 100% battery
      const completed = await fetch(`${baseUrl}/api/admin/servis/talepler/12`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ durum: 'tamamlandi', sarjEt: true }),
      });
      assert.equal(completed.status, 200);
      const completedBody = await completed.json();
      assert.equal(completedBody.vehicleReleased, true);
      assert.ok(queries.some((q) => q.sql.includes('batarya_seviyesi = 100.00')));
    });
  });
});
