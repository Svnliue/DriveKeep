const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const { parseCoordinates, parsePositiveInt } = require('../utils/validation');

function createVehiclesRouter(db) {
  const router = express.Router();

  // GET /api/araclar/konum - Latest PostGIS coordinates and status of all vehicles
  router.get('/konum', async (req, res) => {
    const sqlQuery = `
      SELECT
        A.arac_id,
        A.model,
        AT.tur_adi,
        A.batarya_seviyesi,
        A.durum,
        public.ST_X(KT.geometri) AS boylam,
        public.ST_Y(KT.geometri) AS enlem
      FROM public.arac A
      INNER JOIN public.aracturu AT ON A.tur_id = AT.tur_id
      INNER JOIN LATERAL (
        SELECT geometri
        FROM public.konumtakip
        WHERE arac_id = A.arac_id
        ORDER BY zaman_damgasi DESC
        LIMIT 1
      ) AS KT ON TRUE
      WHERE A.durum IN ('bos', 'kiralandi', 'bakim')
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
      WHERE A.durum = 'bos'
        AND (AT.tur_adi <> 'Scooter' OR A.batarya_seviyesi > 20.00)
      ORDER BY KT.geometri <-> (SELECT user_geom FROM user_location)
      LIMIT $3;
    `;

    const { rows } = await db.query(sqlQuery, [coords.lon, coords.lat, limit]);
    res.json(rows);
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

  return router;
}

module.exports = createVehiclesRouter;
