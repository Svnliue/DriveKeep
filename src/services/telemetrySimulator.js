const { advanceAlongRoad } = require('./amasyaRoadGraph');
const { createAlertAutomation } = require('./alertAutomation');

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
}) {
  let timer = null;
  let running = false;
  const vehicleRouteStates = new Map();
  const resolvedAutomation =
    alertAutomation || createAlertAutomation({ db, realtimeHub, opsEventLog });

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
          K.surus_modu,
          public.ST_Y(KT.geometri) AS enlem,
          public.ST_X(KT.geometri) AS boylam
        FROM public.kiralama K
        JOIN public.arac A ON K.arac_id = A.arac_id
        JOIN public.aracturu AT ON A.tur_id = AT.tur_id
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
