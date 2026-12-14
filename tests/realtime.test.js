const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createRealtimeHub } = require('../src/services/realtimeHub');
const { computeNextStep, createTelemetrySimulator } = require('../src/services/telemetrySimulator');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-jwt-secret-key-at-least-32-chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe', eposta: 'ayse@example.com', rol: 'user' },
  TEST_ENV
);
const ADMIN_TOKEN = signToken(
  { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', rol: 'admin' },
  TEST_ENV
);

describe('Telemetry simulator & battery drain', () => {
  it('drains scooter battery faster in Spor mode than Eko mode and keeps bikes null', () => {
    const eco = computeNextStep(
      { enlem: 40.65, boylam: 35.84, tur_adi: 'Scooter', batarya_seviyesi: 80, surus_modu: 'Eko' },
      () => 0.25
    );
    const sport = computeNextStep(
      { enlem: 40.65, boylam: 35.84, tur_adi: 'Scooter', batarya_seviyesi: 80, surus_modu: 'Spor' },
      () => 0.25
    );
    const bike = computeNextStep(
      { enlem: 40.65, boylam: 35.84, tur_adi: 'Bisiklet', batarya_seviyesi: null, surus_modu: 'Spor' },
      () => 0.25
    );

    assert.ok(sport.bataryaSeviyesi < eco.bataryaSeviyesi);
    assert.equal(eco.bataryaSeviyesi, 79.6);
    assert.equal(sport.bataryaSeviyesi, 78.8);
    assert.equal(bike.bataryaSeviyesi, null);
    assert.notEqual(eco.lat, 40.65);
  });

  it('tick() updates konumtakip, drains battery, and broadcasts vehicle:updated via hub', async () => {
    const events = [];
    const queries = [];
    const hub = {
      broadcast(name, payload) {
        events.push({ name, payload });
      },
    };
    const db = {
      async query(sql, params) {
        queries.push({ sql, params });
        if (sql.includes('FROM public.kiralama K')) {
          return {
            rows: [
              {
                arac_id: 5,
                model: 'Kent',
                durum: 'kiralandi',
                batarya_seviyesi: '78.00',
                tur_adi: 'Scooter',
                kiralama_id: 6,
                surus_modu: 'Standart',
                enlem: 40.66,
                boylam: 35.835,
              },
            ],
          };
        }
        return { rows: [] };
      },
    };

    const sim = createTelemetrySimulator({ db, realtimeHub: hub, randomFn: () => 0.5 });
    const updates = await sim.tick();

    assert.equal(updates.length, 1);
    assert.equal(updates[0].batarya_seviyesi, 77.3);
    assert.ok(queries.some((q) => q.sql.includes('INSERT INTO public.konumtakip')));
    assert.ok(queries.some((q) => q.sql.includes('UPDATE public.arac SET batarya_seviyesi')));
    assert.equal(events.length, 1);
    assert.equal(events[0].name, 'vehicle:updated');
  });
});

describe('Real-time SSE stream & /api/telemetry endpoint', () => {
  it('POST /api/telemetry requires admin role and broadcasts update to SSE clients', async () => {
    const realtimeHub = createRealtimeHub({ heartbeatMs: 60000 });
    const db = {
      async query(sql) {
        if (sql.includes('FROM public.arac A')) {
          return {
            rows: [{ arac_id: 5, model: 'Kent', durum: 'kiralandi', batarya_seviyesi: '70.00', tur_adi: 'Scooter' }],
          };
        }
        if (sql.includes('FROM public.bolge')) {
          return {
            rows: [{ bolge_id: 1, bolge_adi: 'Amasya Merkez', bolge_tipi: 'hizmet_alani', max_hiz_kmh: 25 }],
          };
        }
        return { rows: [] };
      },
    };

    const app = createApp({ db, env: TEST_ENV, realtimeHub });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      // Non-admin -> 403
      const forbidden = await fetch(`${baseUrl}/api/telemetry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ aracId: 5, lat: 40.655, lon: 35.84 }),
      });
      assert.equal(forbidden.status, 403);

      // Connect SSE client
      const controller = new AbortController();
      const sseRes = await fetch(`${baseUrl}/api/stream`, { signal: controller.signal });
      assert.equal(sseRes.status, 200);
      assert.match(sseRes.headers.get('content-type'), /text\/event-stream/);

      const reader = sseRes.body.getReader();
      const decoder = new TextDecoder();

      // Read initial connected event
      const firstChunk = await reader.read();
      assert.match(decoder.decode(firstChunk.value), /event: connected/);

      // Admin sends telemetry update
      const ok = await fetch(`${baseUrl}/api/telemetry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ aracId: 5, lat: 40.655, lon: 35.84, bataryaSeviyesi: 64.5 }),
      });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.equal(body.telemetry.batarya_seviyesi, 64.5);

      // Verify SSE client received vehicle:updated
      const secondChunk = await reader.read();
      const text = decoder.decode(secondChunk.value);
      assert.match(text, /event: vehicle:updated/);
      assert.match(text, /"batarya_seviyesi":64.5/);

      controller.abort();
      await reader.cancel().catch(() => {});
    } finally {
      realtimeHub.closeAll();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
