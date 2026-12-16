const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { estimateRideFare } = require('../src/routes/vehicles');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-reservations-secret-at-least-32-chars',
};

const USER_1 = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@mail.com', rol: 'user' },
  TEST_ENV
);
const USER_2 = signToken(
  { kullanici_id: 2, ad_soyad: 'Ali Kaya', eposta: 'ali@mail.com', rol: 'user' },
  TEST_ENV
);

describe('Vehicle Reservations & Ride Fare Estimator', () => {
  it('estimateRideFare calculates duration and price for Scooter and Bisiklet', () => {
    const scooter = estimateRideFare({
      distanceMeters: 1500,
      vehicleType: 'Scooter',
      acilisUcreti: 15,
      dakikaUcreti: 3.5,
    });
    assert.equal(scooter.mesafeMetre, 1500);
    assert.equal(scooter.tahminiSureDakika, 6);
    assert.equal(scooter.tahminiUcret, 36);
    assert.equal(scooter.tahminiUcretTL, '36.00 TL');

    const bike = estimateRideFare({
      distanceMeters: 100,
      vehicleType: 'Bisiklet',
      acilisUcreti: 10,
      dakikaUcreti: 2,
    });
    assert.equal(bike.tahminiSureDakika, 1);
    assert.equal(bike.tahminiUcret, 12);
  });

  it('allows reserving an available vehicle, blocks others, cancels cleanly, and estimates fare', async () => {
    const vehicle = {
      arac_id: 3,
      model: 'Xiaomi Pro',
      durum: 'bos',
      batarya_seviyesi: 82,
      rezerve_kullanici_id: null,
      rezerve_bitis_zamani: null,
      tur_adi: 'Scooter',
      acilis_ucreti: 15,
      dakika_ucreti: 3.5,
    };

    const runQuery = async (sql, params) => {
      if (sql.includes('WHERE durum = \'rezerve\'') && sql.includes('arac_id <>')) {
        return { rows: [] };
      }
      if (sql.includes('FOR UPDATE OF A')) {
        return { rows: [vehicle] };
      }
      if (sql.includes("SET durum = 'rezerve'")) {
        vehicle.durum = 'rezerve';
        vehicle.rezerve_kullanici_id = params[0];
        vehicle.rezerve_bitis_zamani = new Date(Date.now() + 600_000).toISOString();
        return { rows: [vehicle] };
      }
      if (sql.includes('SELECT arac_id, model, durum, rezerve_kullanici_id')) {
        return { rows: [vehicle] };
      }
      if (sql.includes("SET durum = 'bos', rezerve_kullanici_id = NULL")) {
        vehicle.durum = 'bos';
        vehicle.rezerve_kullanici_id = null;
        vehicle.rezerve_bitis_zamani = null;
        return { rows: [] };
      }
      if (sql.includes('ST_Distance') && sql.includes('WHERE A.arac_id = $1')) {
        return { rows: [{ ...vehicle, mesafe_metre: 1250 }] };
      }
      return { rows: [] };
    };

    const mockDb = {
      query: runQuery,
      async getClient() {
        return { query: runQuery, release() {} };
      },
    };

    const app = createApp({ db: mockDb, env: TEST_ENV });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      // Fare estimate
      const estRes = await fetch(`${baseUrl}/api/araclar/3/tahmin?lat=40.65&lon=35.84`);
      assert.equal(estRes.status, 200);
      const est = await estRes.json();
      assert.equal(est.mesafeMetre, 1250);
      assert.equal(est.tahminiSureDakika, 5);

      // Reserve by User 1
      const resvRes = await fetch(`${baseUrl}/api/araclar/3/rezerve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${USER_1}` },
      });
      assert.equal(resvRes.status, 201);
      const resv = await resvRes.json();
      assert.equal(resv.durum, 'rezerve');

      // User 2 cannot reserve or cancel User 1's vehicle
      const resv2 = await fetch(`${baseUrl}/api/araclar/3/rezerve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${USER_2}` },
      });
      assert.equal(resv2.status, 409);

      const cancel2 = await fetch(`${baseUrl}/api/araclar/3/rezerve`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${USER_2}` },
      });
      assert.equal(cancel2.status, 403);

      // User 1 cancels cleanly
      const cancel1 = await fetch(`${baseUrl}/api/araclar/3/rezerve`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${USER_1}` },
      });
      assert.equal(cancel1.status, 200);
      assert.equal(vehicle.durum, 'bos');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
