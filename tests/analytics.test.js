const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { toCsv } = require('../src/routes/analytics');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-analytics-secret-at-least-32-chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@mail.com', rol: 'user' },
  TEST_ENV
);
const ADMIN_TOKEN = signToken(
  { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', rol: 'admin' },
  TEST_ENV
);

describe('Analytics, Demand Heatmap & CSV/JSON Export', () => {
  it('toCsv escapes commas, quotes, and prepends UTF-8 BOM', () => {
    const csv = toCsv(['model', 'not'], [{ model: 'Xiaomi, "Pro"', not: 'OK' }]);
    assert.ok(csv.startsWith('\uFEFFmodel,not\r\n'));
    assert.ok(csv.includes('"Xiaomi, ""Pro""",OK'));
  });

  it('serves public heatmap, enforces admin RBAC on analytics, and exports CSV/JSON reports', async () => {
    const mockDb = {
      async query(sql) {
        if (sql.includes('TO_CHAR(baslangic_zamani')) {
          return { rows: [{ gun: '2026-12-16', surus_sayisi: 4, gelir: '420.50' }] };
        }
        if (sql.includes('EXTRACT(HOUR FROM baslangic_zamani)')) {
          return { rows: [{ saat: 14, surus_sayisi: 3 }] };
        }
        if (sql.includes('LEFT JOIN public.kiralama')) {
          return {
            rows: [
              { arac_id: 1, model: 'Xiaomi Pro', tur_adi: 'Scooter', surus_sayisi: 5, toplam_gelir: '510.00' },
            ],
          };
        }
        if (sql.includes('FROM public.konumtakip')) {
          return { rows: [{ lat: 40.6525, lon: 35.835, weight: 6 }] };
        }
        if (sql.includes('JOIN public.kullanici U')) {
          return {
            rows: [
              {
                kiralama_id: 1,
                arac_id: 2,
                arac_model: 'Segway G30',
                arac_turu: 'Scooter',
                kullanici: 'Ayşe Yılmaz',
                surus_modu: 'Standart',
                baslangic_zamani: '2026-12-16T10:00:00Z',
                bitis_zamani: '2026-12-16T10:15:00Z',
                toplam_ucret: '67.50',
              },
            ],
          };
        }
        return { rows: [] };
      },
    };

    const app = createApp({ db: mockDb, env: TEST_ENV });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const heatRes = await fetch(`${baseUrl}/api/araclar/isi-haritasi`);
      assert.equal(heatRes.status, 200);
      const heat = await heatRes.json();
      assert.equal(heat[0].weight, 6);

      const forbidden = await fetch(`${baseUrl}/api/admin/analitik`, {
        headers: { Authorization: `Bearer ${USER_TOKEN}` },
      });
      assert.equal(forbidden.status, 403);

      const analyticsRes = await fetch(`${baseUrl}/api/admin/analitik`, {
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(analyticsRes.status, 200);
      const data = await analyticsRes.json();
      assert.equal(data.daily[0].gelir, 420.5);
      assert.equal(data.topVehicles[0].aracId, 1);

      const csvRes = await fetch(`${baseUrl}/api/admin/analitik/rapor?format=csv`, {
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(csvRes.status, 200);
      assert.ok(csvRes.headers.get('content-type').includes('text/csv'));
      const csvText = await csvRes.text();
      assert.ok(csvText.includes('Segway G30'));

      const jsonRes = await fetch(`${baseUrl}/api/admin/analitik/rapor?format=json`, {
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(jsonRes.status, 200);
      const jsonBody = await jsonRes.json();
      assert.equal(jsonBody.totalRows, 1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
