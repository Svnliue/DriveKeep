const { checkPointGeofence } = require('../utils/geofence');
const { formatPriceTL } = require('../utils/validation');

const DRIVE_MODES = ['Eko', 'Standart', 'Spor'];

const VALID_PARKING_SPOTS = [
  { lat: 40.649, lon: 35.826, label: 'İstasyon Caddesi' },
  { lat: 40.6505, lon: 35.8445, label: 'Mehmet Paşa Mahallesi' },
  { lat: 40.6465, lon: 35.8345, label: 'Kocacık Meydanı' },
  { lat: 40.6552, lon: 35.8215, label: 'Şeyhcui Bulvarı' },
  { lat: 40.6525, lon: 35.839, label: 'Şehzadeler Yaya Yolu' },
];

const NO_PARK_TEST_SPOTS = [
  { lat: 40.6542, lon: 35.8336, label: 'Yeşilırmak Kıyı' },
  { lat: 40.658, lon: 35.8312, label: 'Harşena Kalesi Yamacı' },
];

function pickRandom(items, randomFn) {
  if (!items.length) return null;
  const idx = Math.min(items.length - 1, Math.floor(randomFn() * items.length));
  return items[idx];
}

function createDemoTrafficSimulator({
  db,
  realtimeHub = null,
  opsEventLog = null,
  intervalMs = 7000,
  randomFn = Math.random,
}) {
  let timer = null;
  let active = false;
  let stepping = false;

  async function tryStartDemoRental() {
    const [vehiclesRes, usersRes] = await Promise.all([
      db.query(`
        SELECT A.arac_id, A.model, A.batarya_seviyesi, AT.tur_adi, FM.acilis_ucreti
        FROM public.arac A
        JOIN public.aracturu AT ON A.tur_id = AT.tur_id
        JOIN public.fiyatlandirmamodelleri FM ON A.fiyat_model_id = FM.model_id
        WHERE A.durum = 'bos'
          AND (AT.tur_adi <> 'Scooter' OR COALESCE(A.batarya_seviyesi, 0) > 20)
        ORDER BY A.arac_id ASC
      `),
      db.query(`
        SELECT kullanici_id, ad_soyad, bakiye
        FROM public.kullanici
        WHERE rol = 'user'
          AND bakiye >= 25
          AND NOT EXISTS (
            SELECT 1 FROM public.kiralama K
            WHERE K.kullanici_id = public.kullanici.kullanici_id AND K.bitis_zamani IS NULL
          )
        ORDER BY kullanici_id ASC
      `),
    ]);

    const vehicle = pickRandom(vehiclesRes.rows, randomFn);
    const user = pickRandom(usersRes.rows, randomFn);
    if (!vehicle || !user) {
      return { action: 'noop', reason: 'no_available_vehicle_or_user' };
    }

    const surusModu = pickRandom(DRIVE_MODES, randomFn) || 'Standart';
    const client = await db.getClient();
    let kiralamaId;

    try {
      await client.query('BEGIN');
      const procResult = await client.query(
        'CALL public.kiralama_baslat_proseduru($1, $2, $3, NULL)',
        [Number(user.kullanici_id), Number(vehicle.arac_id), surusModu]
      );
      kiralamaId = procResult.rows[0] ? Number(procResult.rows[0].p_kiralama_id) : null;
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    if (realtimeHub) {
      realtimeHub.broadcast('rental:started', {
        kiralamaId,
        kullaniciId: Number(user.kullanici_id),
        aracId: Number(vehicle.arac_id),
        surusModu,
        demo: true,
        timestamp: new Date().toISOString(),
      });
    }

    if (opsEventLog) {
      opsEventLog.record(
        'demo:rental_started',
        'info',
        `Demo: ${user.ad_soyad}, ${vehicle.model} (#${vehicle.arac_id}) kiraladı (${surusModu}).`,
        {
          kiralamaId,
          aracId: Number(vehicle.arac_id),
          kullaniciId: Number(user.kullanici_id),
          surusModu,
        }
      );
    }

    return { action: 'rental_started', kiralamaId, aracId: Number(vehicle.arac_id) };
  }

  async function tryEndOrBlockDemoRental(activeRentals) {
    const rental = pickRandom(activeRentals, randomFn);
    if (!rental) return { action: 'noop', reason: 'no_active_rentals' };

    // 30% chance to simulate a user trying to park inside a forbidden zone
    const simulateNoParkAttempt = randomFn() < 0.3;
    if (simulateNoParkAttempt) {
      const forbiddenSpot = pickRandom(NO_PARK_TEST_SPOTS, randomFn);
      const geofence = await checkPointGeofence(db, forbiddenSpot.lat, forbiddenSpot.lon);
      if (!geofence.canPark) {
        if (opsEventLog) {
          opsEventLog.record(
            'geofence:blocked',
            'warning',
            `Geofence Engeli: ${rental.ad_soyad} (${rental.model} #${rental.arac_id}) ${forbiddenSpot.label} yasak park alanında bitirme denedi — reddedildi.`,
            {
              kiralamaId: Number(rental.kiralama_id),
              aracId: Number(rental.arac_id),
              lat: forbiddenSpot.lat,
              lon: forbiddenSpot.lon,
            }
          );
        }
        return { action: 'geofence_blocked', kiralamaId: Number(rental.kiralama_id) };
      }
    }

    const validSpot = pickRandom(VALID_PARKING_SPOTS, randomFn);
    const geofence = await checkPointGeofence(db, validSpot.lat, validSpot.lon);
    if (!geofence.canPark) {
      return { action: 'noop', reason: 'spot_not_parkable' };
    }

    const client =
      typeof db.getClient === 'function'
        ? await db.getClient()
        : { query: db.query.bind(db), release() {} };

    let ended;
    let feeNumeric;

    try {
      await client.query('BEGIN');

      const updated = await client.query(
        `UPDATE public.kiralama
         SET bitis_zamani = CURRENT_TIMESTAMP
         WHERE kiralama_id = $1 AND bitis_zamani IS NULL
         RETURNING kiralama_id, arac_id, kullanici_id, toplam_ucret`,
        [Number(rental.kiralama_id)]
      );

      if (updated.rows.length === 0) {
        await client.query('ROLLBACK');
        return { action: 'noop', reason: 'already_ended' };
      }

      ended = updated.rows[0];

      await client.query(
        `INSERT INTO public.konumtakip (arac_id, geometri)
         VALUES ($1, public.ST_SetSRID(public.ST_MakePoint($2, $3), 4326))`,
        [Number(ended.arac_id), validSpot.lon, validSpot.lat]
      );

      feeNumeric =
        ended.toplam_ucret !== null && ended.toplam_ucret !== undefined
          ? Number(ended.toplam_ucret)
          : 0;

      if (feeNumeric > 0 && ended.kullanici_id) {
        const balRes = await client.query(
          'SELECT bakiye FROM public.kullanici WHERE kullanici_id = $1 FOR UPDATE',
          [Number(ended.kullanici_id)]
        );
        const currentBalance =
          balRes.rows &&
          balRes.rows.length > 0 &&
          balRes.rows[0].bakiye !== undefined &&
          balRes.rows[0].bakiye !== null
            ? Math.max(0, Number(balRes.rows[0].bakiye))
            : null;
        const chargedFee =
          currentBalance !== null
            ? Number(Math.min(feeNumeric, currentBalance).toFixed(2))
            : feeNumeric;

        if (currentBalance !== null && chargedFee < feeNumeric) {
          await client.query('UPDATE public.kiralama SET toplam_ucret = $1 WHERE kiralama_id = $2', [
            chargedFee,
            Number(ended.kiralama_id),
          ]);
          feeNumeric = chargedFee;
        }

        await client.query(
          `UPDATE public.kullanici
           SET bakiye = GREATEST(0, bakiye - $1)
           WHERE kullanici_id = $2`,
          [chargedFee, Number(ended.kullanici_id)]
        );
        if (chargedFee > 0) {
          await client.query(
            `INSERT INTO public.cuzdan_islemleri (kullanici_id, kiralama_id, islem_tipi, tutar, aciklama)
             VALUES ($1, $2, 'kiralama_odeme', $3, $4)`,
            [
              Number(ended.kullanici_id),
              Number(ended.kiralama_id),
              chargedFee,
              `Kiralama #${ended.kiralama_id} sürüş ücreti`,
            ]
          );
        }
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    if (realtimeHub) {
      realtimeHub.broadcast('rental:ended', {
        kiralamaId: Number(ended.kiralama_id),
        aracId: Number(ended.arac_id),
        demo: true,
        timestamp: new Date().toISOString(),
      });
    }

    if (opsEventLog) {
      opsEventLog.record(
        'demo:rental_ended',
        'success',
        `Demo: ${rental.ad_soyad}, ${rental.model} (#${ended.arac_id}) sürüşünü ${validSpot.label} noktasında bitirdi (${formatPriceTL(feeNumeric)}).`,
        {
          kiralamaId: Number(ended.kiralama_id),
          aracId: Number(ended.arac_id),
          toplamUcret: feeNumeric,
        }
      );
    }

    return { action: 'rental_ended', kiralamaId: Number(ended.kiralama_id) };
  }

  async function step() {
    if (stepping) return { action: 'skipped' };
    stepping = true;

    try {
      const activeRes = await db.query(`
        SELECT K.kiralama_id, K.arac_id, K.kullanici_id, A.model, U.ad_soyad
        FROM public.kiralama K
        JOIN public.arac A ON K.arac_id = A.arac_id
        JOIN public.kullanici U ON K.kullanici_id = U.kullanici_id
        WHERE K.bitis_zamani IS NULL
        ORDER BY K.baslangic_zamani ASC
      `);

      const activeRentals = activeRes.rows;

      if (activeRentals.length < 2) {
        return await tryStartDemoRental();
      }
      if (activeRentals.length >= 5) {
        return await tryEndOrBlockDemoRental(activeRentals);
      }

      if (randomFn() < 0.5) {
        return await tryStartDemoRental();
      }
      return await tryEndOrBlockDemoRental(activeRentals);
    } finally {
      stepping = false;
    }
  }

  function start() {
    if (active) return false;
    active = true;
    timer = setInterval(() => {
      step().catch((err) => {
        console.error('Demo trafik simülatör hatası:', err.message);
      });
    }, intervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    if (opsEventLog) {
      opsEventLog.record(
        'simulation:started',
        'info',
        `Canlı Demo Trafiği başlatıldı (${Math.round(intervalMs / 1000)} sn aralıkla otomatik sürüş akışı).`
      );
    }
    if (realtimeHub) {
      realtimeHub.broadcast('simulation:status', getStatus(), { roles: ['admin'] });
    }
    return true;
  }

  function stop() {
    const wasActive = active;
    active = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (wasActive && opsEventLog) {
      opsEventLog.record('simulation:stopped', 'info', 'Canlı Demo Trafiği durduruldu.');
    }
    if (wasActive && realtimeHub) {
      realtimeHub.broadcast('simulation:status', getStatus(), { roles: ['admin'] });
    }
    return wasActive;
  }

  function isActive() {
    return active;
  }

  function getStatus() {
    return {
      active,
      intervalMs,
    };
  }

  return {
    start,
    stop,
    step,
    isActive,
    getStatus,
  };
}

module.exports = {
  VALID_PARKING_SPOTS,
  NO_PARK_TEST_SPOTS,
  createDemoTrafficSimulator,
};
