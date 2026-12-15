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

function computeNextStep(vehicle, randomFn = Math.random) {
  const mode = vehicle.surus_modu || 'Standart';
  const stepScale = mode === 'Spor' ? 0.00055 : mode === 'Eko' ? 0.00025 : 0.0004;

  const angle = randomFn() * Math.PI * 2;
  const deltaLat = Math.sin(angle) * stepScale;
  const deltaLon = Math.cos(angle) * stepScale;

  const nextLat = Number(
    clamp(Number(vehicle.enlem) + deltaLat, AMASYA_BOUNDS.minLat, AMASYA_BOUNDS.maxLat).toFixed(6)
  );
  const nextLon = Number(
    clamp(Number(vehicle.boylam) + deltaLon, AMASYA_BOUNDS.minLon, AMASYA_BOUNDS.maxLon).toFixed(6)
  );

  let nextBattery = vehicle.batarya_seviyesi !== null && vehicle.batarya_seviyesi !== undefined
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
  };
}

function createTelemetrySimulator({
  db,
  realtimeHub,
  opsEventLog = null,
  intervalMs = 5000,
  randomFn = Math.random,
}) {
  let timer = null;
  let running = false;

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
        const prevBattery =
          vehicle.batarya_seviyesi !== null && vehicle.batarya_seviyesi !== undefined
            ? Number(vehicle.batarya_seviyesi)
            : null;
        const next = computeNextStep(vehicle, randomFn);

        await db.query(
          `INSERT INTO public.konumtakip (arac_id, geometri)
           VALUES ($1, public.ST_SetSRID(public.ST_MakePoint($2, $3), 4326))`,
          [vehicle.arac_id, next.lon, next.lat]
        );

        if (next.bataryaSeviyesi !== null) {
          await db.query(
            'UPDATE public.arac SET batarya_seviyesi = $1 WHERE arac_id = $2',
            [next.bataryaSeviyesi, vehicle.arac_id]
          );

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
              { aracId: Number(vehicle.arac_id), bataryaSeviyesi: next.bataryaSeviyesi }
            );
          }
        }

        const eventPayload = {
          arac_id: Number(vehicle.arac_id),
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
