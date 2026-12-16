const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { normalizePolygonGeoJson } = require('../src/routes/adminZones');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-admin-zones-secret-at-least-32-chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@mail.com', rol: 'user' },
  TEST_ENV
);
const ADMIN_TOKEN = signToken(
  { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', rol: 'admin' },
  TEST_ENV
);

describe('Admin Geofence Polygon CRUD (/api/admin/bolgeler)', () => {
  it('normalizePolygonGeoJson closes open rings and rejects invalid points', () => {
    assert.equal(normalizePolygonGeoJson([[40.65, 35.83], [40.66, 35.84]]), null);
    assert.equal(normalizePolygonGeoJson([[999, 35.83], [40.65, 35.84], [40.66, 35.85]]), null);

    const poly = normalizePolygonGeoJson([
      [40.65, 35.83],
      [40.651, 35.835],
      [40.649, 35.836],
    ]);
    assert.equal(poly.type, 'Polygon');
    assert.equal(poly.coordinates[0].length, 4);
    assert.deepEqual(poly.coordinates[0][0], poly.coordinates[0][3]);
  });

  it('enforces admin RBAC, creates polygon, and protects deleting last service area', async () => {
    const zones = [
      {
        bolge_id: 1,
        bolge_adi: 'Amasya Merkez',
        bolge_tipi: 'hizmet_alani',
        max_hiz_kmh: null,
        aktif: true,
        geojson: { type: 'Polygon', coordinates: [[[35.8, 40.6], [35.9, 40.6], [35.9, 40.7], [35.8, 40.6]]] },
      },
    ];

    const mockDb = {
      async query(sql, params) {
        if (sql.includes('FROM public.bolge') && sql.includes('ORDER BY bolge_id')) {
          return { rows: zones };
        }
        if (sql.includes('INSERT INTO public.bolge')) {
          const created = {
            bolge_id: 2,
            bolge_adi: params[0],
            bolge_tipi: params[1],
            max_hiz_kmh: params[2],
            aktif: true,
            geojson: JSON.parse(params[3]),
          };
          zones.push(created);
          return { rows: [created] };
        }
        if (sql.includes('SELECT bolge_id, bolge_adi, bolge_tipi, aktif FROM public.bolge')) {
          return { rows: zones.filter((z) => z.bolge_id === Number(params[0])) };
        }
        if (sql.includes("bolge_tipi = 'hizmet_alani' AND aktif = TRUE")) {
          const cnt = zones.filter((z) => z.bolge_tipi === 'hizmet_alani' && z.aktif).length;
          return { rows: [{ cnt }] };
        }
        if (sql.includes('DELETE FROM public.bolge')) {
          const idx = zones.findIndex((z) => z.bolge_id === Number(params[0]));
          if (idx >= 0) zones.splice(idx, 1);
          return { rows: [] };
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
      const forbidden = await fetch(`${baseUrl}/api/admin/bolgeler`, {
        headers: { Authorization: `Bearer ${USER_TOKEN}` },
      });
      assert.equal(forbidden.status, 403);

      const createRes = await fetch(`${baseUrl}/api/admin/bolgeler`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          bolgeAdi: 'Yeni Yasak Alan',
          bolgeTipi: 'yasak_park',
          points: [
            [40.651, 35.831],
            [40.652, 35.833],
            [40.65, 35.834],
          ],
        }),
      });
      assert.equal(createRes.status, 201);
      const createdBody = await createRes.json();
      assert.equal(createdBody.bolge.bolge_adi, 'Yeni Yasak Alan');

      // Cannot delete the last active hizmet_alani
      const delService = await fetch(`${baseUrl}/api/admin/bolgeler/1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(delService.status, 409);

      // Can delete the newly created yasak_park zone
      const delNoPark = await fetch(`${baseUrl}/api/admin/bolgeler/2`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(delNoPark.status, 200);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
