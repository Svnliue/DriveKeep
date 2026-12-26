const express = require('express');
const { HttpError } = require('../middleware/errorHandler');

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function createAnalyticsRouter(db, { authenticate, requireRole }) {
  const router = express.Router();
  router.use(authenticate, requireRole('admin'));

  // GET /api/admin/analitik - Daily revenue, hourly demand, top vehicles, ratings & heatmap hotspots
  router.get('/', async (req, res) => {
    const [dailyRes, hourlyRes, topVehiclesRes, heatmapRes, ratingsRes] = await Promise.all([
      db.query(`
        SELECT
          TO_CHAR(baslangic_zamani AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS gun,
          COUNT(*)::INTEGER AS surus_sayisi,
          COALESCE(SUM(toplam_ucret), 0)::NUMERIC(12, 2) AS gelir
        FROM public.kiralama
        GROUP BY gun
        ORDER BY gun DESC
        LIMIT 14
      `),
      db.query(`
        SELECT
          EXTRACT(HOUR FROM baslangic_zamani)::INTEGER AS saat,
          COUNT(*)::INTEGER AS surus_sayisi
        FROM public.kiralama
        GROUP BY saat
        ORDER BY saat ASC
      `),
      db.query(`
        SELECT
          A.arac_id,
          A.model,
          AT.tur_adi,
          COUNT(K.kiralama_id)::INTEGER AS surus_sayisi,
          COALESCE(SUM(K.toplam_ucret), 0)::NUMERIC(12, 2) AS toplam_gelir
        FROM public.arac A
        JOIN public.aracturu AT ON A.tur_id = AT.tur_id
        LEFT JOIN public.kiralama K ON A.arac_id = K.arac_id
        GROUP BY A.arac_id, A.model, AT.tur_adi
        ORDER BY surus_sayisi DESC, toplam_gelir DESC
        LIMIT 6
      `),
      db.query(`
        SELECT
          ROUND(public.ST_Y(geometri)::NUMERIC, 4)::DOUBLE PRECISION AS lat,
          ROUND(public.ST_X(geometri)::NUMERIC, 4)::DOUBLE PRECISION AS lon,
          COUNT(*)::INTEGER AS weight
        FROM public.konumtakip
        GROUP BY 1, 2
        ORDER BY weight DESC
        LIMIT 80
      `),
      db
        .query(`
          SELECT
            COUNT(*)::INTEGER AS toplam_degerlendirme,
            COALESCE(ROUND(AVG(puan)::NUMERIC, 2), 0)::NUMERIC(4, 2) AS ortalama_puan,
            COUNT(*) FILTER (WHERE ariza_tipi IS NOT NULL)::INTEGER AS bildirilen_ariza
          FROM public.surus_degerlendirmeleri
        `)
        .catch(() => ({ rows: [{ toplam_degerlendirme: 0, ortalama_puan: 0, bildirilen_ariza: 0 }] })),
    ]);

    const ratingRow = ratingsRes.rows && ratingsRes.rows[0] ? ratingsRes.rows[0] : {};

    res.json({
      daily: dailyRes.rows
        .map((r) => ({
          gun: r.gun,
          surusSayisi: Number(r.surus_sayisi),
          gelir: Number(r.gelir),
        }))
        .reverse(),
      hourly: hourlyRes.rows.map((r) => ({
        saat: Number(r.saat),
        surusSayisi: Number(r.surus_sayisi),
      })),
      topVehicles: topVehiclesRes.rows.map((r) => ({
        aracId: Number(r.arac_id),
        model: r.model,
        turAdi: r.tur_adi,
        surusSayisi: Number(r.surus_sayisi),
        toplamGelir: Number(r.toplam_gelir),
      })),
      heatmap: heatmapRes.rows.map((r) => ({
        lat: Number(r.lat),
        lon: Number(r.lon),
        weight: Number(r.weight),
      })),
      ratingSummary: {
        toplamDegerlendirme: Number(ratingRow.toplam_degerlendirme || 0),
        ortalamaPuan: Number(ratingRow.ortalama_puan || 0),
        bildirilenAriza: Number(ratingRow.bildirilen_ariza || 0),
      },
    });
  });

  // GET /api/admin/analitik/rapor?format=csv|json - Export rental & revenue report
  router.get('/rapor', async (req, res) => {
    const format = String(req.query.format || 'csv').toLowerCase();
    if (format !== 'csv' && format !== 'json') {
      throw new HttpError(400, "format parametresi 'csv' veya 'json' olmalıdır.");
    }

    const { rows } = await db.query(`
      SELECT
        K.kiralama_id,
        A.arac_id,
        A.model AS arac_model,
        AT.tur_adi AS arac_turu,
        U.ad_soyad AS kullanici,
        K.surus_modu,
        K.baslangic_zamani,
        K.bitis_zamani,
        COALESCE(K.mesafe_metre, 0)::NUMERIC(10, 2) AS mesafe_metre,
        COALESCE(K.ortalama_hiz_kmh, 0)::NUMERIC(6, 2) AS ortalama_hiz_kmh,
        COALESCE(K.toplam_ucret, 0)::NUMERIC(10, 2) AS toplam_ucret
      FROM public.kiralama K
      JOIN public.arac A ON K.arac_id = A.arac_id
      JOIN public.aracturu AT ON A.tur_id = AT.tur_id
      JOIN public.kullanici U ON K.kullanici_id = U.kullanici_id
      ORDER BY K.baslangic_zamani DESC
      LIMIT 500
    `);

    if (format === 'json') {
      res.setHeader('Content-Disposition', 'attachment; filename="drivekeep-rapor.json"');
      return res.json({
        generatedAt: new Date().toISOString(),
        totalRows: rows.length,
        rentals: rows,
      });
    }

    const headers = [
      'kiralama_id',
      'arac_id',
      'arac_model',
      'arac_turu',
      'kullanici',
      'surus_modu',
      'baslangic_zamani',
      'bitis_zamani',
      'mesafe_metre',
      'ortalama_hiz_kmh',
      'toplam_ucret',
    ];
    const csvContent = toCsv(headers, rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="drivekeep-rapor.csv"');
    return res.send(csvContent);
  });

  return router;
}

module.exports = createAnalyticsRouter;
module.exports.toCsv = toCsv;
