const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createOpsEventLog } = require('../src/services/opsEventLog');
const { createDemoTrafficSimulator } = require('../src/services/demoTrafficSimulator');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-simulation-secret-key-at-least-32-chars',
  DEMO_TRAFFIC_INTERVAL_MS: '60000',
};

describe('Ops Event Log & Demo Traffic Simulator', () => {
  it('opsEventLog maintains bounded newest-first history and broadcasts via SSE hub', () => {
    const broadcasts = [];
    const hub = {
      broadcast(event, data) {
        broadcasts.push({ event, data });
      },
    };
    const log = createOpsEventLog({ realtimeHub: hub, maxItems: 3 });

    log.record('evt:1', 'info', 'First');
    log.record('evt:2', 'warning', 'Second');
    log.record('evt:3', 'success', 'Third');
    log.record('evt:4', 'info', 'Fourth');

    const items = log.list();
    assert.equal(items.length, 3);
    assert.equal(items[0].message, 'Fourth');
    assert.equal(items[2].message, 'Second');
    assert.equal(broadcasts.length, 4);
    assert.equal(broadcasts[3].event, 'ops:event');
    assert.equal(broadcasts[3].data.message, 'Fourth');
  });

  it('demoTrafficSimulator starts a rental when active rentals < 2 and logs ops event', async () => {
    const broadcasts = [];
    const hub = {
      broadcast(event, data) {
        broadcasts.push({ event, data });
      },
    };
    const opsEventLog = createOpsEventLog({ realtimeHub: hub });

    const mockDb = {
      async query(sql) {
        if (sql.includes('WHERE K.bitis_zamani IS NULL')) {
          return { rows: [] };
        }
        if (sql.includes("WHERE A.durum = 'bos'")) {
          return {
            rows: [
              { arac_id: 3, model: 'Xiaomi M365', batarya_seviyesi: 88, tur_adi: 'Scooter', acilis_ucreti: 15 },
            ],
          };
        }
        if (sql.includes("WHERE rol = 'user'")) {
          return {
            rows: [{ kullanici_id: 4, ad_soyad: 'Zeynep Kaya', bakiye: 200 }],
          };
        }
        return { rows: [] };
      },
      async getClient() {
        return {
          async query(sql) {
            if (sql.includes('CALL public.kiralama_baslat_proseduru')) {
              return { rows: [{ p_kiralama_id: 99 }] };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
    };

    const sim = createDemoTrafficSimulator({
      db: mockDb,
      realtimeHub: hub,
      opsEventLog,
      randomFn: () => 0.2,
    });

    assert.equal(sim.isActive(), false);
    const result = await sim.step();
    assert.equal(result.action, 'rental_started');
    assert.equal(result.kiralamaId, 99);
    assert.equal(opsEventLog.list()[0].type, 'demo:rental_started');
    assert.ok(broadcasts.some((b) => b.event === 'rental:started'));
  });

  it('demoTrafficSimulator records geofence:blocked warning on no-park attempt', async () => {
    const opsEventLog = createOpsEventLog();
    const mockDb = {
      async query(sql) {
        if (sql.includes('WHERE K.bitis_zamani IS NULL')) {
          return {
            rows: [
              { kiralama_id: 10, arac_id: 1, kullanici_id: 1, model: 'Xiaomi Pro', ad_soyad: 'Ali Yılmaz' },
              { kiralama_id: 11, arac_id: 2, kullanici_id: 2, model: 'Segway G30', ad_soyad: 'Ayşe Demir' },
              { kiralama_id: 12, arac_id: 3, kullanici_id: 3, model: 'Bianchi', ad_soyad: 'Mehmet Can' },
              { kiralama_id: 13, arac_id: 5, kullanici_id: 4, model: 'Segway', ad_soyad: 'Zeynep Kaya' },
              { kiralama_id: 14, arac_id: 6, kullanici_id: 5, model: 'Salcano', ad_soyad: 'Deniz Ak' },
            ],
          };
        }
        if (sql.includes('FROM public.bolge')) {
          return {
            rows: [
              { bolge_id: 1, ad: 'Amasya Merkez', bolge_tipi: 'hizmet_alani', max_hiz_kmh: null },
              { bolge_id: 2, ad: 'Yeşilırmak Kıyı', bolge_tipi: 'yasak_park', max_hiz_kmh: null },
            ],
          };
        }
        return { rows: [] };
      },
      async getClient() {
        throw new Error('Unexpected getClient');
      },
    };

    const sim = createDemoTrafficSimulator({
      db: mockDb,
      opsEventLog,
      randomFn: () => 0.1, // < 0.3 triggers no-park simulation
    });

    const result = await sim.step();
    assert.equal(result.action, 'geofence_blocked');
    assert.equal(opsEventLog.list()[0].type, 'geofence:blocked');
    assert.equal(opsEventLog.list()[0].level, 'warning');
  });
});

describe('Admin Simulation Control Endpoints (/api/admin/simulasyon)', () => {
  let server;
  let baseUrl;
  let appRef;

  const userToken = signToken(
    { kullanici_id: 1, rol: 'user', eposta: 'ali@mail.com', ad_soyad: 'Ali Yılmaz' },
    TEST_ENV
  );
  const adminToken = signToken(
    { kullanici_id: 2, rol: 'admin', eposta: 'admin@drivekeep.local', ad_soyad: 'Admin' },
    TEST_ENV
  );

  before(async () => {
    const mockDb = {
      async query() {
        return { rows: [] };
      },
      async getClient() {
        return { async query() { return { rows: [] }; }, release() {} };
      },
    };

    appRef = createApp({ db: mockDb, env: TEST_ENV });
    await new Promise((resolve) => {
      server = appRef.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    appRef.locals.demoSimulator.stop();
    await new Promise((resolve) => server.close(resolve));
  });

  it('blocks non-admin with 403 and lets admin toggle live demo traffic ON and OFF', async () => {
    const forbidden = await fetch(`${baseUrl}/api/admin/simulasyon`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(forbidden.status, 403);

    const initialRes = await fetch(`${baseUrl}/api/admin/simulasyon`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(initialRes.status, 200);
    const initialBody = await initialRes.json();
    assert.equal(initialBody.active, false);

    const badReq = await fetch(`${baseUrl}/api/admin/simulasyon`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ active: 'yes' }),
    });
    assert.equal(badReq.status, 400);

    const startRes = await fetch(`${baseUrl}/api/admin/simulasyon`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ active: true }),
    });
    assert.equal(startRes.status, 200);
    const startBody = await startRes.json();
    assert.equal(startBody.active, true);
    assert.ok(startBody.events.some((e) => e.type === 'simulation:started'));

    const stopRes = await fetch(`${baseUrl}/api/admin/simulasyon`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ active: false }),
    });
    assert.equal(stopRes.status, 200);
    const stopBody = await stopRes.json();
    assert.equal(stopBody.active, false);
    assert.ok(stopBody.events.some((e) => e.type === 'simulation:stopped'));

    const auditRes = await fetch(`${baseUrl}/api/admin/audit?limit=10`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(auditRes.status, 200);
    const auditBody = await auditRes.json();
    assert.ok(auditBody.count >= 2);
  });

  it('persists opsEventLog entries to operasyon_loglari and hydrates on startup', async () => {
    const persisted = [];
    const mockDb = {
      async query(sql, params) {
        if (sql.includes('INSERT INTO public.operasyon_loglari')) {
          persisted.push({
            log_id: persisted.length + 1,
            olay_tipi: params[0],
            seviye: params[1],
            mesaj: params[2],
            meta: JSON.parse(params[3]),
            olusturma_zamani: params[4],
          });
          return { rows: [] };
        }
        if (sql.includes('FROM public.operasyon_loglari')) {
          return { rows: persisted.slice().reverse() };
        }
        return { rows: [] };
      },
    };

    const logA = createOpsEventLog({ db: mockDb });
    logA.record('geofence:blocked', 'warning', 'Yasak park engeli', { aracId: 5 });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(persisted.length, 1);

    const logB = createOpsEventLog({ db: mockDb });
    const hydrated = await logB.hydrate();
    assert.equal(hydrated.length, 1);
    assert.equal(hydrated[0].type, 'geofence:blocked');
    assert.equal(hydrated[0].meta.aracId, 5);
  });
});
