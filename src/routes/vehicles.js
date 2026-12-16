const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const { parseCoordinates, parsePositiveInt, formatPriceTL } = require('../utils/validation');

const RESERVATION_MINUTES = 10;

function estimateRideFare({ distanceMeters, vehicleType, acilisUcreti, dakikaUcreti }) {
  const speedKmh = vehicleType === 'Bisiklet' ? 12 : 15;
  const metersPerMinute = (speedKmh * 1000) / 60;
  const tahminiSureDakika = Math.max(1, Math.ceil(Number(distanceMeters || 0) / metersPerMinute));
  const openFee = Number(acilisUcreti || 0);
  const perMinFee = Number(dakikaUcreti || 0);
  const tahminiUcret = Number((openFee + tahminiSureDakika * perMinFee).toFixed(2));

  return {
    mesafeMetre: Math.round(Number(distanceMeters || 0)),
    tahminiSureDakika,
    acilisUcreti: openFee,
    dakikaUcreti: perMinFee,
    tahminiUcret,
    tahminiUcretTL: formatPriceTL(tahminiUcret),
  };
}

function createVehiclesRouter(
  db,
  { authenticate = null, realtimeHub = null, opsEventLog = null } = {}
) {
  const router = express.Router();

  // GET /api/araclar/konum - Latest PostGIS coordinates, pricing, reservation, and status
  router.get('/konum', async (req, res) => {
    const sqlQuery = `
      SELECT
        A.arac_id,
        A.model,
        AT.tur_adi,
        A.batarya_seviyesi,
        CASE
          WHEN A.durum = 'rezerve' AND A.rezerve_bitis_zamani <= CURRENT_TIMESTAMP THEN 'bos'
          ELSE A.durum
        END AS durum,
        CASE
          WHEN A.durum = 'rezerve' AND A.rezerve_bitis_zamani > CURRENT_TIMESTAMP THEN A.rezerve_kullanici_id
          ELSE NULL
        END AS rezerve_kullanici_id,
        CASE
          WHEN A.durum = 'rezerve' AND A.rezerve_bitis_zamani > CURRENT_TIMESTAMP THEN A.rezerve_bitis_zamani
          ELSE NULL
        END AS rezerve_bitis_zamani,
        FM.acilis_ucreti,
        FM.dakika_ucreti,
        public.ST_X(KT.geometri) AS boylam,
        public.ST_Y(KT.geometri) AS enlem
      FROM public.arac A
      INNER JOIN public.aracturu AT ON A.tur_id = AT.tur_id
      INNER JOIN public.fiyatlandirmamodelleri FM ON A.fiyat_model_id = FM.model_id
      INNER JOIN LATERAL (
        SELECT geometri
        FROM public.konumtakip
        WHERE arac_id = A.arac_id
        ORDER BY zaman_damgasi DESC
        LIMIT 1
      ) AS KT ON TRUE
      WHERE A.durum IN ('bos', 'rezerve', 'kiralandi', 'bakim')
      ORDER BY A.arac_id ASC;
    `;

    const { rows } = await db.query(sqlQuery);
    res.json(rows);
  });

  // GET /api/araclar/yakin?lat=...&lon=...&limit=3 - Nearest rentable vehicles
  router.get('/yakin', async (req, res) => {
    const coords = parseCoordinates(req.query.lat, req.query.lon);
    if (!coords) {
      throw new HttpError(400, 'Geçerli enlem (-90..90) ve boylam (-180..180) değerleri gereklidir.');
    }

    let limit = 3;
    if (req.query.limit !== undefined) {
      const parsedLimit = parsePositiveInt(req.query.limit);
      if (!parsedLimit || parsedLimit > 10) {
        throw new HttpError(400, 'limit parametresi 1 ile 10 arasında tam sayı olmalıdır.');
      }
      limit = parsedLimit;
    }

    const sqlQuery = `
      WITH user_location AS (
        SELECT public.ST_SetSRID(public.ST_MakePoint($1, $2), 4326) AS user_geom
      )
      SELECT
        A.arac_id,
        A.model,
        AT.tur_adi,
        A.batarya_seviyesi,
        ROUND(
          public.ST_Distance(
            KT.geometri::geography,
            (SELECT user_geom FROM user_location)::geography
          )::NUMERIC,
          2
        ) AS mesafe_metre,
        public.ST_Y(KT.geometri) AS enlem,
        public.ST_X(KT.geometri) AS boylam
      FROM public.arac A
      JOIN public.aracturu AT ON A.tur_id = AT.tur_id
      INNER JOIN LATERAL (
        SELECT geometri
        FROM public.konumtakip
        WHERE arac_id = A.arac_id
        ORDER BY zaman_damgasi DESC
        LIMIT 1
      ) AS KT ON TRUE
      WHERE (A.durum = 'bos' OR (A.durum = 'rezerve' AND A.rezerve_bitis_zamani <= CURRENT_TIMESTAMP))
        AND (AT.tur_adi <> 'Scooter' OR A.batarya_seviyesi > 20.00)
      ORDER BY KT.geometri <-> (SELECT user_geom FROM user_location)
      LIMIT $3;
    `;

    const { rows } = await db.query(sqlQuery, [coords.lon, coords.lat, limit]);
    res.json(rows);
  });

  // GET /api/araclar/isi-haritasi - Aggregated GPS density points for map demand heatmap
  router.get('/isi-haritasi', async (req, res) => {
    const { rows } = await db.query(`
      SELECT
        ROUND(public.ST_Y(geometri)::NUMERIC, 4)::DOUBLE PRECISION AS lat,
        ROUND(public.ST_X(geometri)::NUMERIC, 4)::DOUBLE PRECISION AS lon,
        COUNT(*)::INTEGER AS weight
      FROM public.konumtakip
      GROUP BY 1, 2
      ORDER BY weight DESC
      LIMIT 80
    `);
    res.json(
      rows.map((r) => ({
        lat: Number(r.lat),
        lon: Number(r.lon),
        weight: Number(r.weight),
      }))
    );
  });

  // GET /api/araclar/:id/rota?limit=50 - Chronological GPS track for map polyline
  router.get('/:id/rota', async (req, res) => {
    const aracId = parsePositiveInt(req.params.id);
    if (!aracId) {
      throw new HttpError(400, 'Geçerli bir Araç ID gereklidir.');
    }

    let limit = 50;
    if (req.query.limit !== undefined) {
      const parsedLimit = parsePositiveInt(req.query.limit);
      if (!parsedLimit || parsedLimit > 200) {
        throw new HttpError(400, 'limit parametresi 1 ile 200 arasında tam sayı olmalıdır.');
      }
      limit = parsedLimit;
    }

    const sqlQuery = `
      SELECT enlem, boylam, zaman_damgasi
      FROM (
        SELECT
          public.ST_Y(geometri) AS enlem,
          public.ST_X(geometri) AS boylam,
          zaman_damgasi
        FROM public.konumtakip
        WHERE arac_id = $1
        ORDER BY zaman_damgasi DESC
        LIMIT $2
      ) AS recent
      ORDER BY zaman_damgasi ASC;
    `;

    const { rows } = await db.query(sqlQuery, [aracId, limit]);
    res.json({
      aracId,
      points: rows.map((r) => ({
        lat: Number(r.enlem),
        lon: Number(r.boylam),
        timestamp: r.zaman_damgasi,
      })),
    });
  });

  // GET /api/araclar/:id/tahmin?lat=&lon= - Ride duration & fare estimate to destination
  router.get('/:id/tahmin', async (req, res) => {
    const aracId = parsePositiveInt(req.params.id);
    const coords = parseCoordinates(req.query.lat, req.query.lon);
    if (!aracId) {
      throw new HttpError(400, 'Geçerli bir Araç ID gereklidir.');
    }
    if (!coords) {
      throw new HttpError(400, 'Geçerli hedef koordinatları (lat, lon) gereklidir.');
    }

    const { rows } = await db.query(
      `SELECT
        A.arac_id,
        A.model,
        AT.tur_adi,
        FM.acilis_ucreti,
        FM.dakika_ucreti,
        public.ST_Distance(
          KT.geometri::geography,
          public.ST_SetSRID(public.ST_MakePoint($2, $3), 4326)::geography
        ) AS mesafe_metre
      FROM public.arac A
      JOIN public.aracturu AT ON A.tur_id = AT.tur_id
      JOIN public.fiyatlandirmamodelleri FM ON A.fiyat_model_id = FM.model_id
      INNER JOIN LATERAL (
        SELECT geometri
        FROM public.konumtakip
        WHERE arac_id = A.arac_id
        ORDER BY zaman_damgasi DESC
        LIMIT 1
      ) AS KT ON TRUE
      WHERE A.arac_id = $1`,
      [aracId, coords.lon, coords.lat]
    );

    if (rows.length === 0) {
      throw new HttpError(404, 'Araç bulunamadı.');
    }

    const row = rows[0];
    res.json({
      aracId,
      model: row.model,
      turAdi: row.tur_adi,
      ...estimateRideFare({
        distanceMeters: row.mesafe_metre,
        vehicleType: row.tur_adi,
        acilisUcreti: row.acilis_ucreti,
        dakikaUcreti: row.dakika_ucreti,
      }),
    });
  });

  if (authenticate) {
    // POST /api/araclar/:id/rezerve - Reserve an available vehicle for 10 minutes
    router.post('/:id/rezerve', authenticate, async (req, res) => {
      const aracId = parsePositiveInt(req.params.id);
      if (!aracId) {
        throw new HttpError(400, 'Geçerli bir Araç ID gereklidir.');
      }

      const kullaniciId = req.user.kullaniciId;
      const client =
        typeof db.getClient === 'function'
          ? await db.getClient()
          : { query: db.query.bind(db), release() {} };

      try {
        await client.query('BEGIN');

        // Ensure user has no other active reservation
        const userActive = await client.query(
          `SELECT arac_id FROM public.arac
           WHERE durum = 'rezerve'
             AND rezerve_kullanici_id = $1
             AND rezerve_bitis_zamani > CURRENT_TIMESTAMP
             AND arac_id <> $2`,
          [kullaniciId, aracId]
        );
        if (userActive.rows.length > 0) {
          throw new HttpError(
            409,
            `Zaten Araç #${userActive.rows[0].arac_id} için aktif rezervasyonunuz bulunuyor.`
          );
        }

        const vehicleRes = await client.query(
          `SELECT A.arac_id, A.model, A.durum, A.batarya_seviyesi,
                  A.rezerve_kullanici_id, A.rezerve_bitis_zamani, AT.tur_adi
           FROM public.arac A
           JOIN public.aracturu AT ON A.tur_id = AT.tur_id
           WHERE A.arac_id = $1
           FOR UPDATE OF A`,
          [aracId]
        );

        if (vehicleRes.rows.length === 0) {
          throw new HttpError(404, 'Araç bulunamadı.');
        }

        const v = vehicleRes.rows[0];
        const isExpiredReserve =
          v.durum === 'rezerve' &&
          v.rezerve_bitis_zamani &&
          new Date(v.rezerve_bitis_zamani) <= new Date();

        if (v.durum !== 'bos' && !isExpiredReserve) {
          if (v.durum === 'rezerve' && Number(v.rezerve_kullanici_id) === kullaniciId) {
            throw new HttpError(409, 'Bu araç zaten sizin tarafınızdan rezerve edilmiş.');
          }
          throw new HttpError(409, `Araç rezerve edilemez (mevcut durum: ${v.durum}).`);
        }

        if (v.tur_adi === 'Scooter' && (v.batarya_seviyesi === null || Number(v.batarya_seviyesi) <= 20)) {
          throw new HttpError(409, 'Düşük bataryalı scooter rezerve edilemez.');
        }

        const updated = await client.query(
          `UPDATE public.arac
           SET durum = 'rezerve',
               rezerve_kullanici_id = $1,
               rezerve_bitis_zamani = CURRENT_TIMESTAMP + INTERVAL '10 minutes'
           WHERE arac_id = $2
           RETURNING arac_id, model, durum, rezerve_kullanici_id, rezerve_bitis_zamani`,
          [kullaniciId, aracId]
        );

        await client.query('COMMIT');

        const reserved = updated.rows[0];
        if (realtimeHub) {
          realtimeHub.broadcast('fleet:updated', { action: 'reserved', aracId });
        }
        if (opsEventLog) {
          opsEventLog.record(
            'reservation:created',
            'info',
            `${req.user.adSoyad || `Kullanıcı #${kullaniciId}`}, ${reserved.model} (#${aracId}) aracını ${RESERVATION_MINUTES} dk rezerve etti.`,
            { aracId, kullaniciId }
          );
        }

        res.status(201).json({
          message: `Araç ${RESERVATION_MINUTES} dakika boyunca sizin için ayrıldı.`,
          aracId: Number(reserved.arac_id),
          durum: reserved.durum,
          rezerveKullaniciId: Number(reserved.rezerve_kullanici_id),
          rezerveBitisZamani: reserved.rezerve_bitis_zamani,
        });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    });

    // DELETE /api/araclar/:id/rezerve - Cancel an active vehicle reservation
    router.delete('/:id/rezerve', authenticate, async (req, res) => {
      const aracId = parsePositiveInt(req.params.id);
      if (!aracId) {
        throw new HttpError(400, 'Geçerli bir Araç ID gereklidir.');
      }

      const existing = await db.query(
        'SELECT arac_id, model, durum, rezerve_kullanici_id FROM public.arac WHERE arac_id = $1',
        [aracId]
      );
      if (existing.rows.length === 0) {
        throw new HttpError(404, 'Araç bulunamadı.');
      }

      const v = existing.rows[0];
      if (v.durum !== 'rezerve') {
        throw new HttpError(409, 'Bu araçta aktif rezervasyon bulunmuyor.');
      }

      const isAdmin = req.user.rol === 'admin';
      if (!isAdmin && Number(v.rezerve_kullanici_id) !== req.user.kullaniciId) {
        throw new HttpError(403, 'Başka bir kullanıcıya ait rezervasyonu iptal edemezsiniz.');
      }

      await db.query(
        `UPDATE public.arac
         SET durum = 'bos', rezerve_kullanici_id = NULL, rezerve_bitis_zamani = NULL
         WHERE arac_id = $1`,
        [aracId]
      );

      if (realtimeHub) {
        realtimeHub.broadcast('fleet:updated', { action: 'reservation_cancelled', aracId });
      }
      if (opsEventLog) {
        opsEventLog.record(
          'reservation:cancelled',
          'info',
          `${v.model} (#${aracId}) rezervasyonu iptal edildi, araç tekrar müsait.`,
          { aracId }
        );
      }

      res.json({ message: 'Rezervasyon iptal edildi.', aracId });
    });
  }

  return router;
}

module.exports = createVehiclesRouter;
module.exports.estimateRideFare = estimateRideFare;
