const { advanceAlongRoad } = require('./amasyaRoadGraph');
const { createAlertAutomation } = require('./alertAutomation');
const { checkPointGeofence } = require('../utils/geofence');
const { formatPriceTL } = require('../utils/validation');

const BATTERY_DRAIN_BY_MODE = {
  Eko: 0.4,
  Standart: 0.7,
  Spor: 1.2,
};

const AMASYA_BOUNDS = {
  minLat: 40.632,
  maxLat: 40.672,
  minLon: 35.795,
  maxLon: 35.865,
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function computeNextStep(vehicle, randomFn = Math.random, routeState = null) {
  const mode = vehicle.surus_modu || 'Standart';
  const stepScale = mode === 'Spor' ? 0.00055 : mode === 'Eko' ? 0.00025 : 0.0004;

  const roadStep = advanceAlongRoad({
    lat: Number(vehicle.enlem),
    lon: Number(vehicle.boylam),
    stepDegrees: stepScale,
    routeState,
    randomFn,
  });

  const nextLat = Number(clamp(roadStep.lat, AMASYA_BOUNDS.minLat, AMASYA_BOUNDS.maxLat).toFixed(6));
  const nextLon = Number(clamp(roadStep.lon, AMASYA_BOUNDS.minLon, AMASYA_BOUNDS.maxLon).toFixed(6));

  let nextBattery =
    vehicle.batarya_seviyesi !== null && vehicle.batarya_seviyesi !== undefined
      ? Number(vehicle.batarya_seviyesi)
      : null;

  if (vehicle.tur_adi === 'Scooter' && nextBattery !== null) {
    const drain = BATTERY_DRAIN_BY_MODE[mode] ?? BATTERY_DRAIN_BY_MODE.Standart;
    nextBattery = Number(Math.max(0, nextBattery - drain).toFixed(2));
  }

  return {
    lat: nextLat,
    lon: nextLon,
    bataryaSeviyesi: nextBattery,
    routeState: roadStep.routeState,
  };
}

function createTelemetrySimulator({
  db,
  realtimeHub,
  opsEventLog = null,
  alertAutomation = null,
  intervalMs = 5000,
  randomFn = Math.random,
  enforceBalanceCutoff = true,
}) {
  let timer = null;
  let running = false;
  const vehicleRouteStates = new Map();
  const resolvedAutomation =
    alertAutomation || createAlertAutomation({ db, realtimeHub, opsEventLog });

  async function autoEndActiveRental(vehicle, { reason = 'balance_exhausted', forceMaintenance = false } = {}) {
    const kiralamaId = Number(vehicle.kiralama_id);
    const aracId = Number(vehicle.arac_id);
    const kullaniciId = Number(vehicle.kullanici_id);
    const client =
      typeof db.getClient === 'function'
        ? await db.getClient()
        : { query: db.query.bind(db), release() {} };

    let chargedAmount;

    try {
      await client.query('BEGIN');

      const userRes = await client.query(
        'SELECT bakiye FROM public.kullanici WHERE kullanici_id = $1 FOR UPDATE',
        [kullaniciId]
      );
      const liveBalance =
        userRes.rows && userRes.rows.length > 0
          ? Math.max(0, Number(userRes.rows[0].bakiye))
          : Math.max(0, Number(vehicle.bakiye || 0));

      const estimatedFee = Math.max(0, Number(vehicle.tahmini_ucret || 0));
      chargedAmount = Number(Math.min(estimatedFee, liveBalance).toFixed(2));

      const endedRes = await client.query(
        `UPDATE public.kiralama
         SET bitis_zamani = CURRENT_TIMESTAMP,
             toplam_ucret = $2
         WHERE kiralama_id = $1 AND bitis_zamani IS NULL
         RETURNING kiralama_id, arac_id, kullanici_id, toplam_ucret`,
        [kiralamaId, chargedAmount]
      );

      if (endedRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return false;
      }

      if (forceMaintenance) {
        await client.query(
          "UPDATE public.arac SET durum = 'bakim', rezerve_kullanici_id = NULL, rezerve_bitis_zamani = NULL WHERE arac_id = $1",
          [aracId]
        );
      }

      if (chargedAmount > 0) {
        await client.query(
          `UPDATE public.kullanici
           SET bakiye = GREATEST(0, bakiye - $1)
           WHERE kullanici_id = $2`,
          [chargedAmount, kullaniciId]
        );

        const ledgerDesc =
          reason === 'battery_depleted'
            ? `Kiralama #${kiralamaId} (batarya tükendiği için otomatik sonlandırıldı)`
            : `Kiralama #${kiralamaId} (bakiye limiti ile otomatik sonlandırıldı)`;

        await client.query(
          `INSERT INTO public.cuzdan_islemleri (kullanici_id, kiralama_id, islem_tipi, tutar, aciklama)
           VALUES ($1, $2, 'kiralama_odeme', $3, $4)`,
          [kullaniciId, kiralamaId, chargedAmount, ledgerDesc]
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    vehicleRouteStates.delete(aracId);

    if (realtimeHub) {
      realtimeHub.broadcast('rental:ended', {
        kiralamaId,
        aracId,
        kullaniciId,
        reason,
        toplamUcret: formatPriceTL(chargedAmount),
        timestamp: new Date().toISOString(),
      });
    }

    if (opsEventLog) {
      if (reason === 'battery_depleted') {
        opsEventLog.record(
          'rental:auto_ended_battery',
          'danger',
          `Batarya Tükendi (%0): ${vehicle.model} (#${aracId}) sürüşü (Kiralama #${kiralamaId}) otomatik sonlandırıldı ve araç bakıma alındı (${formatPriceTL(chargedAmount)}).`,
          { kiralamaId, aracId, kullaniciId, chargedAmount }
        );
      } else {
        opsEventLog.record(
          'rental:auto_ended_balance',
          'warning',
          `Bakiye Limiti: ${vehicle.ad_soyad || `Kullanıcı #${kullaniciId}`} (Kiralama #${kiralamaId}, ${vehicle.model} #${aracId}) bakiyesi tükendiği için sürüş otomatik sonlandırıldı (${formatPriceTL(chargedAmount)}).`,
          { kiralamaId, aracId, kullaniciId, chargedAmount }
        );
      }
    }

    return true;
  }

  async function tick() {
    if (running) return [];
    running = true;

    try {
      const { rows } = await db.query(`
        SELECT
          A.arac_id,
          A.model,
          A.durum,
          A.batarya_seviyesi,
          AT.tur_adi,
          K.kiralama_id,
          K.kullanici_id,
          K.surus_modu,
          U.ad_soyad,
          U.bakiye,
          FM.dakika_ucreti,
          ROUND(
            FM.acilis_ucreti + (
              GREATEST(1, CEIL(GREATEST(0, EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - K.baslangic_zamani))) / 60.0))
              * FM.dakika_ucreti
            ),
            2
          ) AS tahmini_ucret,
          public.ST_Y(KT.geometri) AS enlem,
          public.ST_X(KT.geometri) AS boylam
        FROM public.kiralama K
        JOIN public.arac A ON K.arac_id = A.arac_id
        JOIN public.aracturu AT ON A.tur_id = AT.tur_id
        JOIN public.fiyatlandirmamodelleri FM ON A.fiyat_model_id = FM.model_id
        JOIN public.kullanici U ON K.kullanici_id = U.kullanici_id
        INNER JOIN LATERAL (
          SELECT geometri
          FROM public.konumtakip
          WHERE arac_id = A.arac_id
          ORDER BY zaman_damgasi DESC
          LIMIT 1
        ) AS KT ON TRUE
        WHERE K.bitis_zamani IS NULL;
      `);

      const updates = [];

      for (const vehicle of rows) {
        const aracId = Number(vehicle.arac_id);

        // Prepaid balance auto-cutoff: automatically end active ride once estimated fare reaches wallet balance
        if (
          enforceBalanceCutoff &&
          vehicle.bakiye !== undefined &&
          vehicle.bakiye !== null &&
          vehicle.tahmini_ucret !== undefined &&
          vehicle.tahmini_ucret !== null &&
          Number(vehicle.tahmini_ucret) >= Number(vehicle.bakiye)
        ) {
          await autoEndActiveRental(vehicle, { reason: 'balance_exhausted' });
          continue;
        }

        const prevBattery =
          vehicle.batarya_seviyesi !== null && vehicle.batarya_seviyesi !== undefined
            ? Number(vehicle.batarya_seviyesi)
            : null;
        const next = computeNextStep(vehicle, randomFn, vehicleRouteStates.get(aracId) || null);
        vehicleRouteStates.set(aracId, next.routeState);

        await db.query(
          `INSERT INTO public.konumtakip (arac_id, geometri)
           VALUES ($1, public.ST_SetSRID(public.ST_MakePoint($2, $3), 4326))`,
          [vehicle.arac_id, next.lon, next.lat]
        );

        if (next.bataryaSeviyesi !== null) {
          await db.query('UPDATE public.arac SET batarya_seviyesi = $1 WHERE arac_id = $2', [
            next.bataryaSeviyesi,
            vehicle.arac_id,
          ]);

          if (
            opsEventLog &&
            vehicle.tur_adi === 'Scooter' &&
            prevBattery !== null &&
            prevBattery > 20 &&
            next.bataryaSeviyesi <= 20
          ) {
            opsEventLog.record(
              'battery:low',
              'warning',
              `Düşük Batarya Uyarısı: ${vehicle.model} (#${vehicle.arac_id}) bataryası %${Math.round(next.bataryaSeviyesi)} seviyesine düştü.`,
              { aracId, bataryaSeviyesi: next.bataryaSeviyesi }
            );
          }

          if (vehicle.tur_adi === 'Scooter' && next.bataryaSeviyesi <= 15) {
            await resolvedAutomation
              .evaluateLowBattery({
                aracId,
                model: vehicle.model,
                turAdi: vehicle.tur_adi,
                bataryaSeviyesi: next.bataryaSeviyesi,
              })
              .catch(() => {});
          }

          if (vehicle.tur_adi === 'Scooter' && next.bataryaSeviyesi <= 0) {
            await autoEndActiveRental(vehicle, {
              reason: 'battery_depleted',
              forceMaintenance: true,
            });
            continue;
          }
        }

        const eventPayload = {
          arac_id: aracId,
          model: vehicle.model,
          tur_adi: vehicle.tur_adi,
          durum: vehicle.durum,
          enlem: next.lat,
          boylam: next.lon,
          batarya_seviyesi: next.bataryaSeviyesi,
          surus_modu: vehicle.surus_modu,
          timestamp: new Date().toISOString(),
        };

        updates.push(eventPayload);
        if (realtimeHub) {
          realtimeHub.broadcast('vehicle:updated', eventPayload);

          // Live in-ride advisory: low-speed geofence zone & low remaining balance (user-scoped)
          if (vehicle.kullanici_id) {
            const geofence = await checkPointGeofence(db, next.lat, next.lon).catch(() => null);
            const slowZone =
              geofence && Array.isArray(geofence.matchedZones)
                ? geofence.matchedZones.find((z) => z.bolge_tipi === 'dusuk_hiz')
                : null;
            const hasBalanceData =
              vehicle.bakiye !== undefined &&
              vehicle.bakiye !== null &&
              vehicle.tahmini_ucret !== undefined &&
              vehicle.tahmini_ucret !== null;
            const perMinFee = Number(vehicle.dakika_ucreti || 0);
            const remainingBalance = hasBalanceData
              ? Math.max(0, Number((Number(vehicle.bakiye) - Number(vehicle.tahmini_ucret)).toFixed(2)))
              : null;
            const remainingMinutes =
              remainingBalance !== null && perMinFee > 0
                ? Math.floor(remainingBalance / perMinFee)
                : null;
            const lowBalanceWarning = remainingMinutes !== null && remainingMinutes <= 3;
            const active = Boolean(slowZone || lowBalanceWarning);

            realtimeHub.broadcast(
              'ride:advisory',
              {
                kiralamaId: Number(vehicle.kiralama_id),
                aracId,
                model: vehicle.model,
                active,
                lowSpeedZone: slowZone
                  ? {
                      ad: slowZone.bolge_adi,
                      maxSpeedKmh: geofence.maxSpeedKmh || Number(slowZone.max_hiz_kmh || 12),
                    }
                  : null,
                lowBalanceWarning,
                remainingBalance,
                remainingBalanceTL: remainingBalance !== null ? formatPriceTL(remainingBalance) : null,
                remainingMinutes,
                timestamp: new Date().toISOString(),
              },
              { userId: Number(vehicle.kullanici_id), includeAdmins: false }
            );
          }
        }
      }

      return updates;
    } finally {
      running = false;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      tick().catch((err) => {
        console.error('Telemetri simülatör hatası:', err.message);
      });
    }, intervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    tick,
    start,
    stop,
  };
}

module.exports = {
  BATTERY_DRAIN_BY_MODE,
  AMASYA_BOUNDS,
  computeNextStep,
  createTelemetrySimulator,
};
