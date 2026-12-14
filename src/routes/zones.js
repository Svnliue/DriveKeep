const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const { parseCoordinates } = require('../utils/validation');
const { checkPointGeofence } = require('../utils/geofence');

function createZonesRouter(db) {
  const router = express.Router();

  // GET /api/bolgeler - Active PostGIS polygons serialized as GeoJSON
  router.get('/', async (req, res) => {
    const sqlQuery = `
      SELECT
        bolge_id,
        bolge_adi,
        bolge_tipi,
        max_hiz_kmh,
        public.ST_AsGeoJSON(geometri)::json AS geojson
      FROM public.bolge
      WHERE aktif = TRUE
      ORDER BY
        CASE bolge_tipi
          WHEN 'hizmet_alani' THEN 1
          WHEN 'dusuk_hiz' THEN 2
          WHEN 'yasak_park' THEN 3
          ELSE 4
        END,
        bolge_id ASC;
    `;

    const { rows } = await db.query(sqlQuery);
    res.json(rows);
  });

  // GET /api/bolgeler/kontrol?lat=...&lon=... - Check geofence rules for a coordinate
  router.get('/kontrol', async (req, res) => {
    const coords = parseCoordinates(req.query.lat, req.query.lon);
    if (!coords) {
      throw new HttpError(400, 'Geçerli enlem (-90..90) ve boylam (-180..180) değerleri gereklidir.');
    }

    const result = await checkPointGeofence(db, coords.lat, coords.lon);
    res.json({
      lat: coords.lat,
      lon: coords.lon,
      ...result,
    });
  });

  return router;
}

module.exports = createZonesRouter;
