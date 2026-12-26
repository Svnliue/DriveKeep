const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
require('dotenv').config();

const db = require('../../src/config/db');
const { createApp } = require('../../src/app');

describe('Real PostgreSQL + PostGIS E2E Integration Suite', () => {
  let server;
  let baseUrl;
  let app;

  before(async () => {
    app = createApp({
      db,
      env: { ...process.env, CORS_ORIGIN: '*', RATE_LIMIT_DISABLED: 'true' },
    });
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    app.locals.demoSimulator.stop();
    app.locals.realtimeHub.closeAll();
    await new Promise((resolve) => server.close(resolve));
    await db.close();
  });

  it('connects to PostGIS and executes KNN distance & ST_Contains geofence queries', async () => {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.status, 'ok');
    assert.equal(health.database, 'connected');

    const nearby = await fetch(`${baseUrl}/api/araclar/yakin?lat=40.6525&lon=35.835&limit=3`).then(
      (r) => r.json()
    );
    assert.ok(Array.isArray(nearby) && nearby.length > 0);
    for (let i = 1; i < nearby.length; i += 1) {
      assert.ok(Number(nearby[i].mesafe_metre) >= Number(nearby[i - 1].mesafe_metre));
    }

    const noPark = await fetch(`${baseUrl}/api/bolgeler/kontrol?lat=40.6542&lon=35.8336`).then(
      (r) => r.json()
    );
    assert.equal(noPark.canPark, false);

    const slowZone = await fetch(`${baseUrl}/api/bolgeler/kontrol?lat=40.6525&lon=35.839`).then(
      (r) => r.json()
    );
    assert.equal(slowZone.canPark, true);
    assert.equal(slowZone.maxSpeedKmh, 12);

    const outside = await fetch(`${baseUrl}/api/bolgeler/kontrol?lat=41.0&lon=29.0`).then((r) =>
      r.json()
    );
    assert.equal(outside.canPark, false);
    assert.equal(outside.inServiceArea, false);
  });

  it('executes full atomic rental lifecycle with Stored Procedure, Trigger, Wallet & Audit Log', async () => {
    // 1. Login as seeded demo user
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eposta: 'ayse.yilmaz@example.com', sifre: 'Demo123!' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();

    const beforeWallet = await fetch(`${baseUrl}/api/cuzdan`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => r.json());

    // 2. Pick two rentable 'bos' vehicles
    const vehicles = await fetch(`${baseUrl}/api/araclar/konum`).then((r) => r.json());
    const rentables = vehicles.filter(
      (v) => v.durum === 'bos' && (v.tur_adi !== 'Scooter' || Number(v.batarya_seviyesi) > 20)
    );
    assert.ok(rentables.length >= 2, 'Seeded database must have at least two rentable vehicles');
    const rentable = rentables[0];
    const secondRentable = rentables[1];

    // 3. Start rental via Stored Procedure
    const startRes = await fetch(`${baseUrl}/api/kiralamalar/baslat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ aracId: rentable.arac_id, surusModu: 'Eko' }),
    });
    assert.equal(startRes.status, 201);
    const started = await startRes.json();
    assert.ok(started.kiralamaId > 0);

    // 3b. Attempting a second concurrent rental for the same user must fail with 409
    const secondStartRes = await fetch(`${baseUrl}/api/kiralamalar/baslat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ aracId: secondRentable.arac_id, surusModu: 'Standart' }),
    });
    assert.equal(secondStartRes.status, 409);

    // 4. Attempt to park inside Yeşilırmak no-park zone -> must fail with 422 & rollback
    const blockedRes = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        kiralamaId: started.kiralamaId,
        aracId: rentable.arac_id,
        lat: 40.6542,
        lon: 35.8336,
      }),
    });
    assert.equal(blockedRes.status, 422);

    // 5. Park in valid service area -> Trigger calculates fee, releases vehicle, debits wallet
    const endRes = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        kiralamaId: started.kiralamaId,
        aracId: rentable.arac_id,
        lat: 40.649,
        lon: 35.826,
      }),
    });
    assert.equal(endRes.status, 200);
    const ended = await endRes.json();
    assert.ok(ended.toplamUcret && ended.toplamUcret.endsWith('TL'));

    const afterWallet = await fetch(`${baseUrl}/api/cuzdan`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => r.json());
    assert.ok(Number(afterWallet.bakiye) < Number(beforeWallet.bakiye));

    // 6. Verify vehicle returned to 'bos' and audit log persisted in PostgreSQL
    await app.locals.opsEventLog.flush();
    const vehicleRow = await db.query('SELECT durum FROM public.arac WHERE arac_id = $1', [
      rentable.arac_id,
    ]);
    assert.equal(vehicleRow.rows[0].durum, 'bos');

    const auditRows = await db.query(
      "SELECT olay_tipi FROM public.operasyon_loglari WHERE olay_tipi IN ('geofence:blocked', 'rental:ended')"
    );
    assert.ok(auditRows.rows.length >= 2);
  });
});
