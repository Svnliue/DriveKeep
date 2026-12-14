const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { evaluateZones } = require('../src/utils/geofence');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-jwt-secret-key-at-least-32-chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 5, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@example.com', rol: 'user' },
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

describe('Geofence evaluation logic', () => {
  it('blocks parking outside service area', () => {
    const res = evaluateZones([]);
    assert.equal(res.inServiceArea, false);
    assert.equal(res.canPark, false);
    assert.match(res.reason, /Hizmet alanı dışına/);
  });

  it('blocks parking inside a no-park zone even when inside service area', () => {
    const res = evaluateZones([
      { bolge_id: 1, bolge_adi: 'Amasya Merkez', bolge_tipi: 'hizmet_alani', max_hiz_kmh: 25 },
      { bolge_id: 2, bolge_adi: 'Yeşilırmak Kıyı', bolge_tipi: 'yasak_park', max_hiz_kmh: null },
    ]);
    assert.equal(res.inServiceArea, true);
    assert.equal(res.inNoParkZone, true);
    assert.equal(res.canPark, false);
    assert.match(res.reason, /Yeşilırmak Kıyı/);
  });

  it('allows parking in service area and picks lowest speed limit in low-speed zone', () => {
    const res = evaluateZones([
      { bolge_id: 1, bolge_adi: 'Amasya Merkez', bolge_tipi: 'hizmet_alani', max_hiz_kmh: 25 },
      { bolge_id: 4, bolge_adi: 'Şehzadeler Yaya Yolu', bolge_tipi: 'dusuk_hiz', max_hiz_kmh: 12 },
    ]);
    assert.equal(res.canPark, true);
    assert.equal(res.inLowSpeedZone, true);
    assert.equal(res.maxSpeedKmh, 12);
  });
});

describe('Geofencing API & parking enforcement', () => {
  it('GET /api/bolgeler returns active GeoJSON polygons', async () => {
    const db = {
      async query() {
        return {
          rows: [
            {
              bolge_id: 1,
              bolge_adi: 'Amasya Merkez Hizmet Alanı',
              bolge_tipi: 'hizmet_alani',
              max_hiz_kmh: 25,
              geojson: { type: 'Polygon', coordinates: [[[35.79, 40.63], [35.87, 40.63], [35.87, 40.675], [35.79, 40.675], [35.79, 40.63]]] },
            },
          ],
        };
      },
    };

    await withServer(db, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/bolgeler`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.length, 1);
      assert.equal(data[0].geojson.type, 'Polygon');
    });
  });

  it('GET /api/bolgeler/kontrol validates coords and returns ST_Contains evaluation', async () => {
    const db = {
      async query() {
        return {
          rows: [
            { bolge_id: 1, bolge_adi: 'Amasya Merkez', bolge_tipi: 'hizmet_alani', max_hiz_kmh: 25 },
          ],
        };
      },
    };

    await withServer(db, async (baseUrl) => {
      const bad = await fetch(`${baseUrl}/api/bolgeler/kontrol?lat=999&lon=35.84`);
      assert.equal(bad.status, 400);

      const ok = await fetch(`${baseUrl}/api/bolgeler/kontrol?lat=40.65&lon=35.84`);
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.equal(body.canPark, true);
      assert.equal(body.inServiceArea, true);
    });
  });

  it('POST /api/kiralamalar/bitir returns 422 when parking inside a no-park zone and succeeds inside valid service area', async () => {
    let insertedDropoff = false;
    const db = {
      async query(sql, params) {
        if (sql.includes('SELECT kiralama_id, arac_id, kullanici_id, bitis_zamani')) {
          return {
            rows: [{ kiralama_id: 5, arac_id: 2, kullanici_id: 5, bitis_zamani: null }],
          };
        }
        if (sql.includes('FROM public.bolge')) {
          const [lon] = params;
          // Simulate red zone at lon === 35.833
          if (lon === 35.833) {
            return {
              rows: [
                { bolge_id: 1, bolge_adi: 'Amasya Merkez', bolge_tipi: 'hizmet_alani', max_hiz_kmh: 25 },
                { bolge_id: 2, bolge_adi: 'Yeşilırmak Kıyı Yasak Park Bölgesi', bolge_tipi: 'yasak_park', max_hiz_kmh: null },
              ],
            };
          }
          return {
            rows: [{ bolge_id: 1, bolge_adi: 'Amasya Merkez', bolge_tipi: 'hizmet_alani', max_hiz_kmh: 25 }],
          };
        }
        if (sql.startsWith('UPDATE public.kiralama')) {
          return {
            rows: [
              {
                kiralama_id: 5,
                arac_id: 2,
                kullanici_id: 5,
                baslangic_zamani: '2026-06-05T10:00:00.000Z',
                bitis_zamani: '2026-06-05T10:10:00.000Z',
                toplam_ucret: '105.00',
              },
            ],
          };
        }
        if (sql.includes('INSERT INTO public.konumtakip')) {
          insertedDropoff = true;
          return { rows: [] };
        }
        return { rows: [] };
      },
    };

    await withServer(db, async (baseUrl) => {
      const blocked = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ kiralamaId: 5, aracId: 2, lat: 40.654, lon: 35.833 }),
      });
      assert.equal(blocked.status, 422);
      const blockedBody = await blocked.json();
      assert.match(blockedBody.message, /Yasak park bölgesi/);

      const allowed = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ kiralamaId: 5, aracId: 2, lat: 40.652, lon: 35.845 }),
      });
      assert.equal(allowed.status, 200);
      assert.equal(insertedDropoff, true);
    });
  });
});
