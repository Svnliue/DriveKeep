const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const {
  parsePositiveInt,
  parseCoordinates,
  validateDriveMode,
  calculateDurationMinutes,
  formatPriceTL,
} = require('../utils/validation');
const { checkPointGeofence } = require('../utils/geofence');

function createRentalsRouter(db, { authenticate, realtimeHub = null, opsEventLog = null }) {
  const router = express.Router();

  // GET /api/kiralamalar/aktif - Admin sees all active rentals; user sees their own
  router.get('/aktif', authenticate, async (req, res) => {
    const isAdmin = req.user.rol === 'admin';
    const sql = isAdmin
      ? 'SELECT * FROM public.aktif_kiralama_ozet'
      : 'SELECT * FROM public.aktif_kiralama_ozet WHERE kullanici_id = $1';
    const params = isAdmin ? [] : [req.user.kullaniciId];

    const { rows } = await db.query(sql, params);

    const result = rows.map((rental) => ({
      ...rental,
      tahmini_fiyat: formatPriceTL(rental.tahmini_fiyat),
      sure_dakika: calculateDurationMinutes(rental.sure_saniye),
    }));

    res.json(result);
  });

  // GET /api/kiralamalar/gecmis - Admin sees all completed rentals; user sees their own
  router.get('/gecmis', authenticate, async (req, res) => {
    let limit = 50;
    if (req.query.limit !== undefined) {
      const parsedLimit = parsePositiveInt(req.query.limit);
      if (!parsedLimit || parsedLimit > 200) {
        throw new HttpError(400, 'limit parametresi 1 ile 200 arasında tam sayı olmalıdır.');
      }
      limit = parsedLimit;
    }

    const isAdmin = req.user.rol === 'admin';
    const whereClause = isAdmin
      ? 'WHERE K.bitis_zamani IS NOT NULL'
      : 'WHERE K.bitis_zamani IS NOT NULL AND K.kullanici_id = $2';

    const sqlQuery = `
      SELECT
        K.kiralama_id,
        K.kullanici_id,
        U.ad_soyad AS kiralayan_kullanici,
        A.arac_id,
        A.model AS kiralanan_arac,
        K.surus_modu,
        K.baslangic_zamani,
        K.bitis_zamani,
        K.toplam_ucret,
        EXTRACT(EPOCH FROM (K.bitis_zamani - K.baslangic_zamani)) AS sure_saniye,
        FM.dakika_ucreti,
        FM.acilis_ucreti
      FROM public.kiralama K
      JOIN public.kullanici U ON K.kullanici_id = U.kullanici_id
      JOIN public.arac A ON K.arac_id = A.arac_id
      JOIN public.fiyatlandirmamodelleri FM ON A.fiyat_model_id = FM.model_id
      ${whereClause}
      ORDER BY K.bitis_zamani DESC
      LIMIT $1;
    `;

    const params = isAdmin ? [limit] : [limit, req.user.kullaniciId];
    const { rows } = await db.query(sqlQuery, params);

    const completedRentals = rows.map((rental) => {
      const sureDakika = calculateDurationMinutes(rental.sure_saniye);
      const calculatedTotal =
        rental.toplam_ucret !== null && rental.toplam_ucret !== undefined
          ? Number(rental.toplam_ucret)
          : Number(rental.acilis_ucreti) + sureDakika * Number(rental.dakika_ucreti);

      return {
        ...rental,
        sure_dakika: sureDakika,
        toplam_ucret: Number(calculatedTotal.toFixed(2)),
        tahmini_fiyat: formatPriceTL(calculatedTotal),
      };
    });

    res.json(completedRentals);
  });

  // POST /api/kiralamalar/baslat - Authenticated user starts a rental
  router.post('/baslat', authenticate, async (req, res) => {
    const body = req.body || {};
    const aracId = parsePositiveInt(body.aracId);
    const surusModu = validateDriveMode(body.surusModu);

    if (!aracId) {
      throw new HttpError(400, 'Geçerli bir Araç ID gereklidir.');
    }
    if (!surusModu) {
      throw new HttpError(400, 'Geçersiz sürüş modu. Eko, Standart veya Spor seçiniz.');
    }

    const kullaniciId = req.user.kullaniciId;
    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      const procResult = await client.query(
        'CALL public.kiralama_baslat_proseduru($1, $2, $3, NULL)',
        [kullaniciId, aracId, surusModu]
      );

      const kiralamaId = procResult.rows[0] ? Number(procResult.rows[0].p_kiralama_id) : null;

      await client.query('COMMIT');

      if (realtimeHub) {
        realtimeHub.broadcast('rental:started', {
          kiralamaId,
          kullaniciId,
          aracId,
          surusModu,
          timestamp: new Date().toISOString(),
        });
      }
      if (opsEventLog) {
        opsEventLog.record(
          'rental:started',
          'info',
          `${req.user.adSoyad || `Kullanıcı #${kullaniciId}`}, Araç #${aracId} için sürüş başlattı (${surusModu}).`,
          { kiralamaId, kullaniciId, aracId, surusModu }
        );
      }

      res.status(201).json({
        success: true,
        message: 'Kiralama başarıyla başlatıldı.',
        kiralamaId,
        kullaniciId,
        aracId,
        surusModu,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // POST /api/kiralamalar/bitir - Only rental owner or admin can end an active rental
  router.post('/bitir', authenticate, async (req, res) => {
    const body = req.body || {};
    const kiralamaId = parsePositiveInt(body.kiralamaId);
    const aracId = body.aracId !== undefined ? parsePositiveInt(body.aracId) : null;
    const hasCoords = body.lat !== undefined || body.lon !== undefined;
    const coords = hasCoords ? parseCoordinates(body.lat, body.lon) : null;

    if (!kiralamaId) {
      throw new HttpError(400, 'Geçerli bir Kiralama ID gereklidir.');
    }
    if (body.aracId !== undefined && !aracId) {
      throw new HttpError(400, 'Geçersiz Araç ID.');
    }
    if (hasCoords && !coords) {
      throw new HttpError(400, 'Geçersiz park koordinatları.');
    }

    const client =
      typeof db.getClient === 'function'
        ? await db.getClient()
        : { query: db.query.bind(db), release() {} };

    let rentalData;
    let kalanBakiye = null;

    try {
      await client.query('BEGIN');

      const existing = await client.query(
        'SELECT kiralama_id, arac_id, kullanici_id, bitis_zamani FROM public.kiralama WHERE kiralama_id = $1 FOR UPDATE',
        [kiralamaId]
      );

      if (existing.rows.length === 0) {
        throw new HttpError(404, 'Kiralama kaydı bulunamadı.');
      }

      const record = existing.rows[0];
      const isAdmin = req.user.rol === 'admin';
      if (!isAdmin && Number(record.kullanici_id) !== req.user.kullaniciId) {
        throw new HttpError(403, 'Başka bir kullanıcıya ait kiralamayı sonlandıramazsınız.');
      }
      if (aracId && Number(record.arac_id) !== aracId) {
        throw new HttpError(400, 'Belirtilen Araç ID bu kiralama kaydı ile eşleşmiyor.');
      }
      if (record.bitis_zamani !== null) {
        throw new HttpError(409, 'Bu kiralama zaten sonlandırılmış.');
      }

      if (coords) {
        const geofence = await checkPointGeofence(client, coords.lat, coords.lon);
        if (!geofence.canPark) {
          if (opsEventLog) {
            opsEventLog.record(
              'geofence:blocked',
              'warning',
              `Geofence Engeli: Kiralama #${kiralamaId} (Araç #${record.arac_id}) park denemesi reddedildi — ${geofence.reason}`,
              { kiralamaId, aracId: Number(record.arac_id), lat: coords.lat, lon: coords.lon }
            );
          }
          throw new HttpError(422, geofence.reason);
        }
      }

      const updateRental = await client.query(
        `UPDATE public.kiralama
         SET bitis_zamani = CURRENT_TIMESTAMP
         WHERE kiralama_id = $1 AND bitis_zamani IS NULL
         RETURNING kiralama_id, arac_id, kullanici_id, baslangic_zamani, bitis_zamani, toplam_ucret`,
        [kiralamaId]
      );

      if (updateRental.rows.length === 0) {
        throw new HttpError(409, 'Bu kiralama zaten sonlandırılmış.');
      }

      rentalData = updateRental.rows[0];

      if (coords) {
        await client.query(
          `INSERT INTO public.konumtakip (arac_id, geometri)
           VALUES ($1, public.ST_SetSRID(public.ST_MakePoint($2, $3), 4326))`,
          [Number(rentalData.arac_id), coords.lon, coords.lat]
        );
      }

      const feeNumeric =
        rentalData.toplam_ucret !== null && rentalData.toplam_ucret !== undefined
          ? Number(rentalData.toplam_ucret)
          : 0;

      if (feeNumeric > 0 && rentalData.kullanici_id) {
        const balanceRes = await client.query(
          'SELECT bakiye FROM public.kullanici WHERE kullanici_id = $1 FOR UPDATE',
          [Number(rentalData.kullanici_id)]
        );
        const currentBalance =
          balanceRes.rows &&
          balanceRes.rows.length > 0 &&
          balanceRes.rows[0].bakiye !== undefined &&
          balanceRes.rows[0].bakiye !== null
            ? Math.max(0, Number(balanceRes.rows[0].bakiye))
            : null;

        const chargedFee =
          currentBalance !== null
            ? Number(Math.min(feeNumeric, currentBalance).toFixed(2))
            : feeNumeric;

        if (currentBalance !== null && chargedFee < feeNumeric) {
          await client.query(
            'UPDATE public.kiralama SET toplam_ucret = $1 WHERE kiralama_id = $2',
            [chargedFee, Number(rentalData.kiralama_id)]
          );
          rentalData.toplam_ucret = chargedFee;
        }

        const walletRes = await client.query(
          `UPDATE public.kullanici
           SET bakiye = GREATEST(0, bakiye - $1)
           WHERE kullanici_id = $2
           RETURNING bakiye`,
          [chargedFee, Number(rentalData.kullanici_id)]
        );
        if (walletRes.rows && walletRes.rows.length > 0) {
          kalanBakiye = Number(walletRes.rows[0].bakiye);
        }

        if (chargedFee > 0) {
          await client.query(
            `INSERT INTO public.cuzdan_islemleri (kullanici_id, kiralama_id, islem_tipi, tutar, aciklama)
             VALUES ($1, $2, 'kiralama_odeme', $3, $4)`,
            [
              Number(rentalData.kullanici_id),
              Number(rentalData.kiralama_id),
              chargedFee,
              currentBalance !== null && chargedFee < feeNumeric
                ? `Kiralama #${rentalData.kiralama_id} (bakiye limiti tahsilatı)`
                : `Kiralama #${rentalData.kiralama_id} sürüş ücreti`,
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

    const sureSaniye = Math.floor(
      (new Date(rentalData.bitis_zamani) - new Date(rentalData.baslangic_zamani)) / 1000
    );
    const sureDakika = calculateDurationMinutes(sureSaniye);

    const responsePayload = {
      message: 'Kiralama başarıyla bitirildi.',
      kiralamaId: Number(rentalData.kiralama_id),
      aracId: Number(rentalData.arac_id),
      sureDakika,
      toplamUcret:
        rentalData.toplam_ucret !== null && rentalData.toplam_ucret !== undefined
          ? formatPriceTL(rentalData.toplam_ucret)
          : null,
      kalanBakiye: kalanBakiye !== null ? formatPriceTL(kalanBakiye) : null,
      baslangic_zamani: rentalData.baslangic_zamani,
      bitis_zamani: rentalData.bitis_zamani,
    };

    if (realtimeHub) {
      realtimeHub.broadcast('rental:ended', {
        kiralamaId: responsePayload.kiralamaId,
        aracId: responsePayload.aracId,
        timestamp: new Date().toISOString(),
      });
    }
    if (opsEventLog) {
      opsEventLog.record(
        'rental:ended',
        'success',
        `Kiralama #${responsePayload.kiralamaId} (Araç #${responsePayload.aracId}) sonlandırıldı (${sureDakika} dk · ${responsePayload.toplamUcret || '0.00 TL'}).`,
        {
          kiralamaId: responsePayload.kiralamaId,
          aracId: responsePayload.aracId,
          sureDakika,
        }
      );
    }

    res.json(responsePayload);
  });

  return router;
}

module.exports = createRentalsRouter;
