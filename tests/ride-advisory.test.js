const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createTelemetrySimulator } = require('../src/services/telemetrySimulator');

describe('Live In-Ride Low-Speed & Low-Balance Advisories', () => {
  it('broadcasts user-scoped ride:advisory when rider is inside dusuk_hiz zone and has <= 3 min balance left', async () => {
    const broadcasts = [];
    const hub = {
      broadcast(event, data, options) {
        broadcasts.push({ event, data, options });
      },
    };

    const db = {
      async query(sql) {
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
                kullanici_id: 3,
                surus_modu: 'Standart',
                ad_soyad: 'Elif Kaya',
                bakiye: '60.00',
                dakika_ucreti: '7.00',
                tahmini_ucret: '49.00',
                enlem: 40.6525,
                boylam: 35.839,
              },
            ],
          };
        }
        if (sql.includes('FROM public.bolge')) {
          return {
            rows: [
              { bolge_id: 1, bolge_adi: 'Amasya Merkez', bolge_tipi: 'hizmet_alani', max_hiz_kmh: 25 },
              {
                bolge_id: 4,
                bolge_adi: 'Şehzadeler Yaya Yolu (Düşük Hız)',
                bolge_tipi: 'dusuk_hiz',
                max_hiz_kmh: 12,
              },
            ],
          };
        }
        return { rows: [] };
      },
    };

    const sim = createTelemetrySimulator({ db, realtimeHub: hub, randomFn: () => 0.5 });
    await sim.tick();

    const advisory = broadcasts.find((b) => b.event === 'ride:advisory');
    assert.ok(advisory);
    assert.equal(advisory.data.active, true);
    assert.equal(advisory.data.lowSpeedZone.maxSpeedKmh, 12);
    assert.equal(advisory.data.lowBalanceWarning, true);
    assert.equal(advisory.data.remainingMinutes, 1);
    assert.equal(advisory.data.remainingBalanceTL, '11.00 TL');
    assert.deepEqual(advisory.options, { userId: 3, includeAdmins: false });
  });
});
