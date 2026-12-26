const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createRealtimeHub } = require('../src/services/realtimeHub');
const { createTelemetrySimulator } = require('../src/services/telemetrySimulator');
const { createOpsEventLog } = require('../src/services/opsEventLog');
const { normalizePolygonGeoJson } = require('../src/routes/adminZones');
const { getClientIp } = require('../src/middleware/rateLimit');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-security-consistency-secret-32chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@mail.com', rol: 'user' },
  TEST_ENV
);
const ADMIN_TOKEN = signToken(
  { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', rol: 'admin' },
  TEST_ENV
);

describe('Security & Consistency Audit Fixes', () => {
  it('getClientIp ignores spoofed X-Forwarded-For unless trustProxy is true', () => {
    const req = {
      headers: { 'x-forwarded-for': '198.51.100.77, 10.0.0.1' },
      socket: { remoteAddress: '127.0.0.1' },
      ip: '127.0.0.1',
    };
    assert.equal(getClientIp(req), '127.0.0.1');
    assert.equal(getClientIp(req, { trustProxy: false }), '127.0.0.1');
    assert.equal(getClientIp(req, { trustProxy: true }), '198.51.100.77');
  });

  it('realtimeHub scopes ops:event strictly to admin SSE clients and blocks guest/user leaks', async () => {
    const realtimeHub = createRealtimeHub({ heartbeatMs: 60000, maxClientsPerIp: 5 });
    const opsEventLog = createOpsEventLog({ realtimeHub });
    const app = createApp({
      db: { async query() { return { rows: [] }; } },
      env: TEST_ENV,
      realtimeHub,
      opsEventLog,
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const guestAc = new AbortController();
    const adminAc = new AbortController();

    try {
      const guestRes = await fetch(`${baseUrl}/api/stream`, { signal: guestAc.signal });
      const adminRes = await fetch(`${baseUrl}/api/stream?token=${encodeURIComponent(ADMIN_TOKEN)}`, {
        signal: adminAc.signal,
      });
      assert.equal(guestRes.status, 200);
      assert.equal(adminRes.status, 200);

      const guestReader = guestRes.body.getReader();
      const adminReader = adminRes.body.getReader();
      const decoder = new TextDecoder();

      const guestConn = decoder.decode((await guestReader.read()).value);
      const adminConn = decoder.decode((await adminReader.read()).value);
      assert.match(guestConn, /"role":"guest"/);
      assert.match(adminConn, /"role":"admin"/);

      // Emit admin-only ops event followed by public fleet event
      opsEventLog.record('rental:started', 'info', 'Gizli PII: Ayşe Yılmaz sürüş başlattı');
      realtimeHub.broadcast('fleet:updated', { action: 'ping' });

      // Guest must receive ONLY fleet:updated (never ops:event)
      const guestNext = decoder.decode((await guestReader.read()).value);
      assert.doesNotMatch(guestNext, /ops:event/);
      assert.doesNotMatch(guestNext, /Gizli PII/);
      assert.match(guestNext, /event: fleet:updated/);

      // Admin must receive ops:event
      const adminNext = decoder.decode((await adminReader.read()).value);
      assert.match(adminNext, /event: ops:event/);
      assert.match(adminNext, /Gizli PII/);

      guestAc.abort();
      adminAc.abort();
      await guestReader.cancel().catch(() => {});
      await adminReader.cancel().catch(() => {});
    } finally {
      realtimeHub.closeAll();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('normalizePolygonGeoJson rejects self-intersecting bowtie and zero-area collinear polygons', () => {
    // Bowtie (self-intersecting)
    const bowtie = normalizePolygonGeoJson([
      [40.65, 35.83],
      [40.66, 35.84],
      [40.66, 35.83],
      [40.65, 35.84],
    ]);
    assert.equal(bowtie, null);

    // Collinear zero-area points
    const collinear = normalizePolygonGeoJson([
      [40.65, 35.83],
      [40.651, 35.831],
      [40.652, 35.832],
    ]);
    assert.equal(collinear, null);
  });

  it('telemetrySimulator auto-ends scooter ride and moves vehicle to bakim when battery hits 0%', async () => {
    const broadcasts = [];
    const queries = [];
    const hub = {
      broadcast(event, data) {
        broadcasts.push({ event, data });
      },
    };
    const opsEventLog = createOpsEventLog({ realtimeHub: hub });

    const runQuery = async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM public.kiralama K')) {
        return {
          rows: [
            {
              arac_id: 9,
              model: 'Çakıl',
              durum: 'kiralandi',
              batarya_seviyesi: '0.50',
              tur_adi: 'Scooter',
              kiralama_id: 42,
              kullanici_id: 1,
              surus_modu: 'Standart',
              ad_soyad: 'Ayşe Yılmaz',
              bakiye: '150.00',
              tahmini_ucret: '42.00',
              enlem: 40.652,
              boylam: 35.835,
            },
          ],
        };
      }
      if (sql.includes('SELECT bakiye FROM public.kullanici')) {
        return { rows: [{ bakiye: '150.00' }] };
      }
      if (sql.includes('UPDATE public.kiralama')) {
        return { rows: [{ kiralama_id: 42, arac_id: 9, kullanici_id: 1, toplam_ucret: params[1] }] };
      }
      return { rows: [] };
    };

    const mockDb = {
      query: runQuery,
      async getClient() {
        return { query: runQuery, release() {} };
      },
    };

    const sim = createTelemetrySimulator({ db: mockDb, realtimeHub: hub, opsEventLog });
    const updates = await sim.tick();
    assert.equal(updates.length, 0);

    const maintUpdate = queries.find((q) => q.sql.includes("SET durum = 'bakim'"));
    assert.ok(maintUpdate);

    const ended = broadcasts.find((b) => b.event === 'rental:ended');
    assert.ok(ended);
    assert.equal(ended.data.reason, 'battery_depleted');
    assert.equal(opsEventLog.list()[0].type, 'rental:auto_ended_battery');
  });

  it('GET /api/admin/ozet includes rezerve_arac and rejects non-admin access', async () => {
    const mockDb = {
      async query(sql) {
        if (sql.includes('FROM public.arac')) {
          return {
            rows: [
              {
                toplam_arac: 25,
                musait_arac: 18,
                rezerve_arac: 1,
                kiradaki_arac: 3,
                bakimdaki_arac: 3,
                dusuk_batarya_arac: 2,
              },
            ],
          };
        }
        return {
          rows: [{ aktif_kiralama: 3, tamamlanan_kiralama: 10, toplam_gelir: '1250.00' }],
        };
      },
    };
    const app = createApp({ db: mockDb, env: TEST_ENV });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      const userRes = await fetch(`${baseUrl}/api/admin/ozet`, {
        headers: { Authorization: `Bearer ${USER_TOKEN}` },
      });
      assert.equal(userRes.status, 403);

      const adminRes = await fetch(`${baseUrl}/api/admin/ozet`, {
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(adminRes.status, 200);
      const body = await adminRes.json();
      assert.equal(body.rezerve_arac, 1);
      assert.equal(
        body.musait_arac + body.rezerve_arac + body.kiradaki_arac + body.bakimdaki_arac,
        body.toplam_arac
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
