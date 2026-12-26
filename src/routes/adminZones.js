const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const { parsePositiveInt, parseCoordinates } = require('../utils/validation');

const ALLOWED_ZONE_TYPES = new Set(['hizmet_alani', 'yasak_park', 'dusuk_hiz']);

function segmentsIntersect(p1, p2, q1, q2) {
  const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const onSegment = (a, b, c) =>
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1]);

  const o1 = orient(p1, p2, q1);
  const o2 = orient(p1, p2, q2);
  const o3 = orient(q1, q2, p1);
  const o4 = orient(q1, q2, p2);

  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }
  if (o1 === 0 && onSegment(p1, p2, q1)) return true;
  if (o2 === 0 && onSegment(p1, p2, q2)) return true;
  if (o3 === 0 && onSegment(q1, q2, p1)) return true;
  if (o4 === 0 && onSegment(q1, q2, p2)) return true;
  return false;
}

function hasSelfIntersection(ring) {
  const edgeCount = ring.length - 1;
  for (let i = 0; i < edgeCount; i += 1) {
    for (let j = i + 1; j < edgeCount; j += 1) {
      // Skip adjacent edges (including wrap-around between first and last edge)
      if (j === i + 1 || (i === 0 && j === edgeCount - 1)) continue;
      if (segmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
        return true;
      }
    }
  }
  return false;
}

function computeRingArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(sum) / 2;
}

function normalizePolygonGeoJson(rawPoints) {
  if (!Array.isArray(rawPoints) || rawPoints.length < 3 || rawPoints.length > 100) {
    return null;
  }

  const ring = [];
  for (const pt of rawPoints) {
    let lat;
    let lon;
    if (Array.isArray(pt) && pt.length >= 2) {
      [lat, lon] = pt;
    } else if (pt && typeof pt === 'object') {
      lat = pt.lat;
      lon = pt.lon ?? pt.lng;
    } else {
      return null;
    }
    const parsed = parseCoordinates(lat, lon);
    if (!parsed) return null;
    const coord = [Number(parsed.lon.toFixed(6)), Number(parsed.lat.toFixed(6))];
    const prev = ring[ring.length - 1];
    if (!prev || prev[0] !== coord[0] || prev[1] !== coord[1]) {
      ring.push(coord);
    }
  }

  if (ring.length < 3) return null;

  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }

  if (ring.length < 4) return null;
  // Reject degenerate/collinear polygons (~< 10 m^2) or self-intersecting rings
  if (computeRingArea(ring) < 1e-10 || hasSelfIntersection(ring)) {
    return null;
  }

  return {
    type: 'Polygon',
    coordinates: [ring],
  };
}

function createAdminZonesRouter(
  db,
  { authenticate, requireRole, realtimeHub = null, opsEventLog = null }
) {
  const router = express.Router();
  router.use(authenticate, requireRole('admin'));

  // GET /api/admin/bolgeler - List all zones (active and inactive)
  router.get('/', async (req, res) => {
    const { rows } = await db.query(`
      SELECT
        bolge_id,
        bolge_adi,
        bolge_tipi,
        max_hiz_kmh,
        aktif,
        public.ST_AsGeoJSON(geometri)::json AS geojson
      FROM public.bolge
      ORDER BY bolge_id ASC
    `);
    res.json(rows);
  });

  // POST /api/admin/bolgeler - Create a new PostGIS Polygon zone
  router.post('/', async (req, res) => {
    const body = req.body || {};
    const bolgeAdi = typeof body.bolgeAdi === 'string' ? body.bolgeAdi.trim() : '';
    const bolgeTipi = typeof body.bolgeTipi === 'string' ? body.bolgeTipi.trim() : '';

    if (bolgeAdi.length < 3 || bolgeAdi.length > 100) {
      throw new HttpError(400, 'Bölge adı 3 ile 100 karakter arasında olmalıdır.');
    }
    if (!ALLOWED_ZONE_TYPES.has(bolgeTipi)) {
      throw new HttpError(
        400,
        "Bölge tipi 'hizmet_alani', 'yasak_park' veya 'dusuk_hiz' olmalıdır."
      );
    }

    let maxHizKmh = null;
    if (bolgeTipi === 'dusuk_hiz') {
      const parsedSpeed =
        body.maxHizKmh !== undefined && body.maxHizKmh !== null && body.maxHizKmh !== ''
          ? parsePositiveInt(body.maxHizKmh)
          : 12;
      if (!parsedSpeed || parsedSpeed < 5 || parsedSpeed > 50) {
        throw new HttpError(400, 'Düşük hız bölgesi için hız limiti 5–50 km/s arasında olmalıdır.');
      }
      maxHizKmh = parsedSpeed;
    } else if (body.maxHizKmh !== undefined && body.maxHizKmh !== null && body.maxHizKmh !== '') {
      const parsedSpeed = parsePositiveInt(body.maxHizKmh);
      if (!parsedSpeed || parsedSpeed > 50) {
        throw new HttpError(400, 'Hız limiti 1–50 km/s arasında olmalıdır.');
      }
      maxHizKmh = parsedSpeed;
    }

    const polygon = normalizePolygonGeoJson(body.points);
    if (!polygon) {
      throw new HttpError(400, 'Geçerli bir poligon için en az 3 koordinat noktası gereklidir.');
    }

    const inserted = await db.query(
      `INSERT INTO public.bolge (bolge_adi, bolge_tipi, max_hiz_kmh, geometri, aktif)
       VALUES (
         $1,
         $2,
         $3,
         public.ST_SetSRID(public.ST_GeomFromGeoJSON($4), 4326),
         TRUE
       )
       RETURNING
         bolge_id,
         bolge_adi,
         bolge_tipi,
         max_hiz_kmh,
         aktif,
         public.ST_AsGeoJSON(geometri)::json AS geojson`,
      [bolgeAdi, bolgeTipi, maxHizKmh, JSON.stringify(polygon)]
    );

    const zone = inserted.rows[0];
    if (realtimeHub) {
      realtimeHub.broadcast('zones:updated', { action: 'created', bolgeId: Number(zone.bolge_id) });
    }
    if (opsEventLog) {
      opsEventLog.record(
        'zone:created',
        'info',
        `Yeni geofence bölgesi eklendi: ${zone.bolge_adi} (${zone.bolge_tipi}).`,
        { bolgeId: Number(zone.bolge_id), bolgeTipi: zone.bolge_tipi }
      );
    }

    res.status(201).json({
      message: 'Yeni geofence bölgesi haritaya eklendi.',
      bolge: zone,
    });
  });

  // PATCH /api/admin/bolgeler/:id - Toggle zone active state or edit metadata
  router.patch('/:id', async (req, res) => {
    const bolgeId = parsePositiveInt(req.params.id);
    if (!bolgeId) {
      throw new HttpError(400, 'Geçersiz Bölge ID.');
    }

    const body = req.body || {};
    const existing = await db.query(
      'SELECT bolge_id, bolge_adi, bolge_tipi, max_hiz_kmh, aktif FROM public.bolge WHERE bolge_id = $1',
      [bolgeId]
    );
    if (existing.rows.length === 0) {
      throw new HttpError(404, 'Bölge bulunamadı.');
    }

    const current = existing.rows[0];
    const nextAktif = typeof body.aktif === 'boolean' ? body.aktif : current.aktif;
    const nextAdi =
      typeof body.bolgeAdi === 'string' && body.bolgeAdi.trim().length >= 3
        ? body.bolgeAdi.trim()
        : current.bolge_adi;

    if (current.bolge_tipi === 'hizmet_alani' && current.aktif && !nextAktif) {
      const activeService = await db.query(
        "SELECT COUNT(*)::INTEGER AS cnt FROM public.bolge WHERE bolge_tipi = 'hizmet_alani' AND aktif = TRUE"
      );
      if (Number(activeService.rows[0]?.cnt || 0) <= 1) {
        throw new HttpError(409, 'En az bir aktif hizmet alanı kalmalıdır.');
      }
    }

    const updated = await db.query(
      `UPDATE public.bolge
       SET bolge_adi = $1, aktif = $2
       WHERE bolge_id = $3
       RETURNING bolge_id, bolge_adi, bolge_tipi, max_hiz_kmh, aktif, public.ST_AsGeoJSON(geometri)::json AS geojson`,
      [nextAdi, nextAktif, bolgeId]
    );

    if (realtimeHub) {
      realtimeHub.broadcast('zones:updated', { action: 'updated', bolgeId });
    }
    if (opsEventLog) {
      opsEventLog.record(
        'zone:updated',
        'info',
        `Geofence bölgesi güncellendi: ${updated.rows[0].bolge_adi} (${nextAktif ? 'Aktif' : 'Pasif'}).`,
        { bolgeId, aktif: nextAktif }
      );
    }

    res.json({
      message: 'Bölge güncellendi.',
      bolge: updated.rows[0],
    });
  });

  // DELETE /api/admin/bolgeler/:id - Delete a geofence polygon
  router.delete('/:id', async (req, res) => {
    const bolgeId = parsePositiveInt(req.params.id);
    if (!bolgeId) {
      throw new HttpError(400, 'Geçersiz Bölge ID.');
    }

    const existing = await db.query(
      'SELECT bolge_id, bolge_adi, bolge_tipi, aktif FROM public.bolge WHERE bolge_id = $1',
      [bolgeId]
    );
    if (existing.rows.length === 0) {
      throw new HttpError(404, 'Bölge bulunamadı.');
    }

    const target = existing.rows[0];
    if (target.bolge_tipi === 'hizmet_alani' && target.aktif) {
      const activeService = await db.query(
        "SELECT COUNT(*)::INTEGER AS cnt FROM public.bolge WHERE bolge_tipi = 'hizmet_alani' AND aktif = TRUE"
      );
      if (Number(activeService.rows[0]?.cnt || 0) <= 1) {
        throw new HttpError(409, 'Son aktif hizmet alanı silinemez.');
      }
    }

    await db.query('DELETE FROM public.bolge WHERE bolge_id = $1', [bolgeId]);

    if (realtimeHub) {
      realtimeHub.broadcast('zones:updated', { action: 'deleted', bolgeId });
    }
    if (opsEventLog) {
      opsEventLog.record(
        'zone:deleted',
        'warning',
        `Geofence bölgesi silindi: ${target.bolge_adi} (#${bolgeId}).`,
        { bolgeId }
      );
    }

    res.json({ message: 'Geofence bölgesi silindi.', bolgeId });
  });

  return router;
}

module.exports = createAdminZonesRouter;
module.exports.normalizePolygonGeoJson = normalizePolygonGeoJson;
