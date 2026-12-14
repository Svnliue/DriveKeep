const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const { parsePositiveInt, parseCoordinates } = require('../utils/validation');
const { checkPointGeofence } = require('../utils/geofence');

function createTelemetryRouter(db, { realtimeHub, authenticate, requireRole }) {
  const router = express.Router();

  // POST /api/telemetry - Ingest GPS & battery update from IoT device or operator
  router.post('/', authenticate, requireRole('admin'), async (req, res) => {
    const body = req.body || {};
    const aracId = parsePositiveInt(body.aracId);
    const coords = parseCoordinates(body.lat, body.lon);

    if (!aracId) {
      throw new HttpError(400, 'Geçerli bir Araç ID gereklidir.');
    }
    if (!coords) {
      throw new HttpError(400, 'Geçerli enlem ve boylam gereklidir.');
    }

    let batarya = null;
    if (body.bataryaSeviyesi !== undefined && body.bataryaSeviyesi !== null) {
      const parsedBattery = Number(body.bataryaSeviyesi);
      if (!Number.isFinite(parsedBattery) || parsedBattery < 0 || parsedBattery > 100) {
        throw new HttpError(400, 'Batarya seviyesi 0 ile 100 arasında olmalıdır.');
      }
      batarya = Number(parsedBattery.toFixed(2));
    }

    const vehicleRes = await db.query(
      `SELECT A.arac_id, A.model, A.durum, A.batarya_seviyesi, AT.tur_adi
       FROM public.arac A
       JOIN public.aracturu AT ON A.tur_id = AT.tur_id
       WHERE A.arac_id = $1`,
      [aracId]
    );

    if (vehicleRes.rows.length === 0) {
      throw new HttpError(404, 'Araç bulunamadı.');
    }

    await db.query(
      `INSERT INTO public.konumtakip (arac_id, geometri)
       VALUES ($1, public.ST_SetSRID(public.ST_MakePoint($2, $3), 4326))`,
      [aracId, coords.lon, coords.lat]
    );

    if (batarya !== null) {
      await db.query('UPDATE public.arac SET batarya_seviyesi = $1 WHERE arac_id = $2', [batarya, aracId]);
    }

    const geofence = await checkPointGeofence(db, coords.lat, coords.lon);
    const vehicle = vehicleRes.rows[0];
    const effectiveBattery = batarya !== null ? batarya : vehicle.batarya_seviyesi;

    const eventPayload = {
      arac_id: Number(vehicle.arac_id),
      model: vehicle.model,
      tur_adi: vehicle.tur_adi,
      durum: vehicle.durum,
      enlem: coords.lat,
      boylam: coords.lon,
      batarya_seviyesi: effectiveBattery !== null ? Number(effectiveBattery) : null,
      maxSpeedKmh: geofence.maxSpeedKmh,
      timestamp: new Date().toISOString(),
    };

    if (realtimeHub) {
      realtimeHub.broadcast('vehicle:updated', eventPayload);
    }

    res.json({
      success: true,
      telemetry: eventPayload,
      geofence,
    });
  });

  return router;
}

module.exports = createTelemetryRouter;
