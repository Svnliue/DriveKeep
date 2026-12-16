const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createTelemetrySimulator } = require('../src/services/telemetrySimulator');
const { createOpsEventLog } = require('../src/services/opsEventLog');
const { createApp } = require('../src/app');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-balance-cutoff-secret-at-least-32-chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@mail.com', rol: 'user' },
  TEST_ENV
);

describe('Prepaid Wallet Balance Auto-Cutoff', () => {
  it('auto-ends an active rental in telemetrySimulator.tick() when estimated fare reaches user balance', async () => {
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
              arac_id: 2,
              model: 'Segway Ninebot',
              durum: 'kiralandi',
              batarya_seviyesi: 75,
              tur_adi: 'Scooter',
              kiralama_id: 7,
              kullanici_id: 1,
              surus_modu: 'Standart',
              ad_soyad: 'Ayşe Yılmaz',
              bakiye: '160.00',
              tahmini_ucret: '7115.00',
              enlem: 40.6524,
              boylam: 35.8342,
            },
          ],
        };
      }
      if (sql.includes('SELECT bakiye FROM public.kullanici')) {
        return { rows: [{ bakiye: '160.00' }] };
      }
      if (sql.includes('UPDATE public.kiralama')) {
        return {
          rows: [{ kiralama_id: 7, arac_id: 2, kullanici_id: 1, toplam_ucret: params[1] }],
        };
      }
      return { rows: [] };
    };

    const mockDb = {
      query: runQuery,
      async getClient() {
        return { query: runQuery, release() {} };
      },
    };

    const simulator = createTelemetrySimulator({
      db: mockDb,
      realtimeHub: hub,
      opsEventLog,
    });

    const updates = await simulator.tick();
    assert.equal(updates.length, 0);

    // Charged amount must be capped to exact prepaid balance (160.00 TL), NOT 7115.00 TL
    const endQuery = queries.find((q) => q.sql.includes('UPDATE public.kiralama'));
    assert.ok(endQuery);
    assert.equal(endQuery.params[1], 160);

    const ledgerQuery = queries.find((q) => q.sql.includes('INSERT INTO public.cuzdan_islemleri'));
    assert.ok(ledgerQuery);
    assert.equal(ledgerQuery.params[2], 160);

    const endedBroadcast = broadcasts.find((b) => b.event === 'rental:ended');
    assert.ok(endedBroadcast);
    assert.equal(endedBroadcast.data.reason, 'balance_exhausted');
    assert.equal(endedBroadcast.data.toplamUcret, '160.00 TL');

    assert.equal(opsEventLog.list()[0].type, 'rental:auto_ended_balance');
  });

  it('caps manual POST /api/kiralamalar/bitir ledger debit to available prepaid balance', async () => {
    const ledgerInserts = [];
    const runQuery = async (sql, params = []) => {
      if (sql.includes('SELECT kiralama_id, arac_id, kullanici_id, bitis_zamani')) {
        return { rows: [{ kiralama_id: 7, arac_id: 2, kullanici_id: 1, bitis_zamani: null }] };
      }
      if (sql.includes('SET bitis_zamani = CURRENT_TIMESTAMP')) {
        return {
          rows: [
            {
              kiralama_id: 7,
              arac_id: 2,
              kullanici_id: 1,
              baslangic_zamani: '2026-12-15T10:00:00.000Z',
              bitis_zamani: '2026-12-16T10:00:00.000Z',
              toplam_ucret: '7115.00',
            },
          ],
        };
      }
      if (sql.includes('SELECT bakiye FROM public.kullanici')) {
        return { rows: [{ bakiye: '160.00' }] };
      }
      if (sql.includes('UPDATE public.kullanici')) {
        return { rows: [{ bakiye: '0.00' }] };
      }
      if (sql.includes('INSERT INTO public.cuzdan_islemleri')) {
        ledgerInserts.push(params);
        return { rows: [] };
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
      const res = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ kiralamaId: 7, aracId: 2 }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.toplamUcret, '160.00 TL');
      assert.equal(body.kalanBakiye, '0.00 TL');
      assert.equal(ledgerInserts.length, 1);
      assert.equal(ledgerInserts[0][2], 160);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
