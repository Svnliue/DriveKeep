const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const { parsePositiveInt, parseCoordinates, formatPriceTL } = require('../utils/validation');

const ADMIN_ALLOWED_STATUSES = new Set(['bos', 'bakim']);

function createAdminRouter(
  db,
  { authenticate, requireRole, realtimeHub = null, opsEventLog = null, demoSimulator = null }
) {
  const router = express.Router();
  router.use(authenticate, requireRole('admin'));

  // GET /api/admin/ozet - Fleet KPI summary
  router.get('/ozet', async (req, res) => {
    const [fleetRes, revenueRes] = await Promise.all([
      db.query(`
        SELECT
          COUNT(*)::INTEGER AS toplam_arac,
          COUNT(*) FILTER (WHERE durum = 'bos' OR (durum = 'rezerve' AND rezerve_bitis_zamani <= CURRENT_TIMESTAMP))::INTEGER AS musait_arac,
          COUNT(*) FILTER (WHERE durum = 'rezerve' AND rezerve_bitis_zamani > CURRENT_TIMESTAMP)::INTEGER AS rezerve_arac,
          COUNT(*) FILTER (WHERE durum = 'kiralandi')::INTEGER AS kiradaki_arac,
          COUNT(*) FILTER (WHERE durum = 'bakim')::INTEGER AS bakimdaki_arac,
          COUNT(*) FILTER (WHERE batarya_seviyesi IS NOT NULL AND batarya_seviyesi <= 20)::INTEGER AS dusuk_batarya_arac
        FROM public.arac
      `),
      db.query(`
        SELECT
          COUNT(*) FILTER (WHERE bitis_zamani IS NULL)::INTEGER AS aktif_kiralama,
          COUNT(*) FILTER (WHERE bitis_zamani IS NOT NULL)::INTEGER AS tamamlanan_kiralama,
          COALESCE(SUM(toplam_ucret) FILTER (WHERE bitis_zamani IS NOT NULL), 0)::NUMERIC(12, 2) AS toplam_gelir
        FROM public.kiralama
      `),
    ]);

    const fleet = fleetRes.rows[0] || {};
    const rev = revenueRes.rows[0] || {};
    const toplamGelir = Number(rev.toplam_gelir || 0);

    res.json({
      toplam_arac: Number(fleet.toplam_arac || 0),
      musait_arac: Number(fleet.musait_arac || 0),
      rezerve_arac: Number(fleet.rezerve_arac || 0),
      kiradaki_arac: Number(fleet.kiradaki_arac || 0),
      bakimdaki_arac: Number(fleet.bakimdaki_arac || 0),
      dusuk_batarya_arac: Number(fleet.dusuk_batarya_arac || 0),
      aktif_kiralama: Number(rev.aktif_kiralama || 0),
      tamamlanan_kiralama: Number(rev.tamamlanan_kiralama || 0),
      toplam_gelir: toplamGelir,
      toplam_gelir_tl: formatPriceTL(toplamGelir),
    });
  });

  // POST /api/admin/araclar - Add a new vehicle with initial PostGIS location
  router.post('/araclar', async (req, res) => {
    const body = req.body || {};
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    const turId = parsePositiveInt(body.turId);
    const fiyatModelId = parsePositiveInt(body.fiyatModelId ?? body.turId);
    const coords = parseCoordinates(body.lat ?? 40.652, body.lon ?? 35.84);

    if (model.length < 2 || model.length > 50) {
      throw new HttpError(400, 'Araç modeli 2 ile 50 karakter arasında olmalıdır.');
    }
    if (!turId || !fiyatModelId) {
      throw new HttpError(400, 'Geçerli araç türü ve fiyatlandırma modeli gereklidir.');
    }
    if (!coords) {
      throw new HttpError(400, 'Geçerli başlangıç koordinatları gereklidir.');
    }

    let batarya = null;
    if (body.bataryaSeviyesi !== undefined && body.bataryaSeviyesi !== null && body.bataryaSeviyesi !== '') {
      const parsed = Number(body.bataryaSeviyesi);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
        throw new HttpError(400, 'Batarya seviyesi 0 ile 100 arasında olmalıdır.');
      }
      batarya = Number(parsed.toFixed(2));
    }

    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      const inserted = await client.query(
        `INSERT INTO public.arac (tur_id, fiyat_model_id, model, durum, batarya_seviyesi)
         VALUES ($1, $2, $3, 'bos', $4)
         RETURNING arac_id, tur_id, fiyat_model_id, model, durum, batarya_seviyesi`,
        [turId, fiyatModelId, model, batarya]
      );

      const newVehicle = inserted.rows[0];
      await client.query(
        `INSERT INTO public.konumtakip (arac_id, geometri)
         VALUES ($1, public.ST_SetSRID(public.ST_MakePoint($2, $3), 4326))`,
        [newVehicle.arac_id, coords.lon, coords.lat]
      );

      await client.query('COMMIT');

      if (realtimeHub) {
        realtimeHub.broadcast('fleet:updated', {
          action: 'created',
          aracId: Number(newVehicle.arac_id),
        });
      }
      if (opsEventLog) {
        opsEventLog.record(
          'fleet:created',
          'info',
          `Filoya yeni araç eklendi: ${newVehicle.model} (#${newVehicle.arac_id}).`,
          { aracId: Number(newVehicle.arac_id) }
        );
      }

      res.status(201).json({
        message: 'Yeni araç filoya eklendi.',
        arac: {
          ...newVehicle,
          enlem: coords.lat,
          boylam: coords.lon,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // PATCH /api/admin/araclar/:id/durum - Toggle vehicle maintenance status (bos <-> bakim)
  router.patch('/araclar/:id/durum', async (req, res) => {
    const aracId = parsePositiveInt(req.params.id);
    const yeniDurum = req.body && typeof req.body.durum === 'string' ? req.body.durum.trim() : '';

    if (!aracId) {
      throw new HttpError(400, 'Geçersiz Araç ID.');
    }
    if (!ADMIN_ALLOWED_STATUSES.has(yeniDurum)) {
      throw new HttpError(400, "Durum yalnızca 'bos' veya 'bakim' olabilir.");
    }

    const current = await db.query(
      'SELECT arac_id, durum FROM public.arac WHERE arac_id = $1',
      [aracId]
    );
    if (current.rows.length === 0) {
      throw new HttpError(404, 'Araç bulunamadı.');
    }
    if (current.rows[0].durum === 'kiralandi') {
      throw new HttpError(409, 'Kirada olan bir aracın durumu değiştirilemez.');
    }

    const updated = await db.query(
      'UPDATE public.arac SET durum = $1, rezerve_kullanici_id = NULL, rezerve_bitis_zamani = NULL WHERE arac_id = $2 RETURNING arac_id, model, durum, batarya_seviyesi',
      [yeniDurum, aracId]
    );

    if (realtimeHub) {
      realtimeHub.broadcast('fleet:updated', { action: 'status_changed', aracId });
    }
    if (opsEventLog) {
      opsEventLog.record(
        'fleet:status_changed',
        yeniDurum === 'bakim' ? 'warning' : 'success',
        `${updated.rows[0].model} (#${aracId}) durumu '${yeniDurum}' olarak güncellendi.`,
        { aracId, durum: yeniDurum }
      );
    }

    res.json({
      message: `Araç durumu '${yeniDurum}' olarak güncellendi.`,
      arac: updated.rows[0],
    });
  });

  // POST /api/admin/araclar/:id/sarj - Recharge a scooter to 100% (or requested level)
  router.post('/araclar/:id/sarj', async (req, res) => {
    const aracId = parsePositiveInt(req.params.id);
    if (!aracId) {
      throw new HttpError(400, 'Geçersiz Araç ID.');
    }

    const rawLevel = req.body && req.body.bataryaSeviyesi !== undefined ? req.body.bataryaSeviyesi : 100;
    const level = Number(rawLevel);
    if (!Number.isFinite(level) || level < 1 || level > 100) {
      throw new HttpError(400, 'Batarya seviyesi 1 ile 100 arasında olmalıdır.');
    }

    const current = await db.query(
      `SELECT A.arac_id, A.model, A.durum, AT.tur_adi
       FROM public.arac A
       JOIN public.aracturu AT ON A.tur_id = AT.tur_id
       WHERE A.arac_id = $1`,
      [aracId]
    );
    if (current.rows.length === 0) {
      throw new HttpError(404, 'Araç bulunamadı.');
    }
    if (current.rows[0].tur_adi !== 'Scooter') {
      throw new HttpError(400, 'Sadece scooter araçları şarj edilebilir.');
    }

    const updated = await db.query(
      'UPDATE public.arac SET batarya_seviyesi = $1 WHERE arac_id = $2 RETURNING arac_id, model, durum, batarya_seviyesi',
      [Number(level.toFixed(2)), aracId]
    );

    if (realtimeHub) {
      realtimeHub.broadcast('fleet:updated', { action: 'charged', aracId });
    }
    if (opsEventLog) {
      opsEventLog.record(
        'fleet:charged',
        'success',
        `${updated.rows[0].model} (#${aracId}) bataryası %${Math.round(level)} seviyesine şarj edildi.`,
        { aracId, bataryaSeviyesi: Number(level.toFixed(2)) }
      );
    }

    res.json({
      message: `Araç bataryası %${Math.round(level)} seviyesine getirildi.`,
      arac: updated.rows[0],
    });
  });

  // GET /api/admin/simulasyon - Demo traffic status & recent live ops events
  router.get('/simulasyon', (req, res) => {
    const status = demoSimulator
      ? demoSimulator.getStatus()
      : { active: false, intervalMs: 7000 };
    res.json({
      ...status,
      events: opsEventLog ? opsEventLog.list() : [],
    });
  });

  // POST /api/admin/simulasyon - Toggle live demo traffic ON/OFF
  router.post('/simulasyon', (req, res) => {
    const body = req.body || {};
    if (typeof body.active !== 'boolean') {
      throw new HttpError(400, "'active' alanı boolean (true/false) olmalıdır.");
    }
    if (!demoSimulator) {
      throw new HttpError(503, 'Demo simülatör servisi bu ortamda aktif değil.');
    }

    if (body.active) {
      demoSimulator.start();
    } else {
      demoSimulator.stop();
    }

    const status = demoSimulator.getStatus();
    res.json({
      message: status.active
        ? 'Canlı demo trafiği başlatıldı.'
        : 'Canlı demo trafiği durduruldu.',
      ...status,
      events: opsEventLog ? opsEventLog.list() : [],
    });
  });

  // GET /api/admin/audit - Persistent operational audit log (supports ?limit=&level=)
  router.get('/audit', async (req, res) => {
    const limit = req.query.limit !== undefined ? parsePositiveInt(req.query.limit) : 50;
    if (!limit || limit > 200) {
      throw new HttpError(400, 'limit parametresi 1 ile 200 arasında olmalıdır.');
    }
    const level = typeof req.query.level === 'string' ? req.query.level.trim() : null;
    const events = opsEventLog
      ? await opsEventLog.listPersistent({ limit, level })
      : [];
    res.json({ count: events.length, events });
  });

  // GET /api/admin/tarifeler - List pricing models
  router.get('/tarifeler', async (req, res) => {
    const { rows } = await db.query(`
      SELECT model_id, model_adi, acilis_ucreti, dakika_ucreti
      FROM public.fiyatlandirmamodelleri
      ORDER BY model_id ASC
    `);
    res.json(
      rows.map((r) => ({
        model_id: Number(r.model_id),
        model_adi: r.model_adi,
        acilis_ucreti: Number(r.acilis_ucreti),
        dakika_ucreti: Number(r.dakika_ucreti),
      }))
    );
  });

  // PATCH /api/admin/tarifeler/:id - Update opening and per-minute fees
  router.patch('/tarifeler/:id', async (req, res) => {
    const modelId = parsePositiveInt(req.params.id);
    const body = req.body || {};
    const acilis = Number(body.acilisUcreti);
    const dakika = Number(body.dakikaUcreti);

    if (!modelId) {
      throw new HttpError(400, 'Geçersiz tarife ID.');
    }
    if (!Number.isFinite(acilis) || acilis < 0 || acilis > 500) {
      throw new HttpError(400, 'Açılış ücreti 0 ile 500 TL arasında olmalıdır.');
    }
    if (!Number.isFinite(dakika) || dakika < 0 || dakika > 200) {
      throw new HttpError(400, 'Dakika ücreti 0 ile 200 TL arasında olmalıdır.');
    }

    const updated = await db.query(
      `UPDATE public.fiyatlandirmamodelleri
       SET acilis_ucreti = $1, dakika_ucreti = $2
       WHERE model_id = $3
       RETURNING model_id, model_adi, acilis_ucreti, dakika_ucreti`,
      [Number(acilis.toFixed(2)), Number(dakika.toFixed(2)), modelId]
    );
    if (updated.rows.length === 0) {
      throw new HttpError(404, 'Fiyatlandırma modeli bulunamadı.');
    }

    const row = updated.rows[0];
    if (realtimeHub) {
      realtimeHub.broadcast('fleet:updated', { action: 'pricing_updated', modelId });
    }
    if (opsEventLog) {
      opsEventLog.record(
        'pricing:updated',
        'info',
        `Tarife güncellendi: ${row.model_adi} (Açılış ${formatPriceTL(row.acilis_ucreti)}, Dakika ${formatPriceTL(row.dakika_ucreti)}).`,
        { modelId }
      );
    }

    res.json({
      message: 'Tarife ücretleri güncellendi.',
      tarife: {
        model_id: Number(row.model_id),
        model_adi: row.model_adi,
        acilis_ucreti: Number(row.acilis_ucreti),
        dakika_ucreti: Number(row.dakika_ucreti),
      },
    });
  });

  // GET /api/admin/kuponlar - List all promo codes
  router.get('/kuponlar', async (req, res) => {
    const { rows } = await db.query(`
      SELECT kod_id, kod, tutar, kullanim_limiti, kullanim_sayisi, aktif, olusturulma_zamani
      FROM public.promosyon_kodlari
      ORDER BY kod_id DESC
    `);
    res.json(
      rows.map((r) => ({
        ...r,
        kod_id: Number(r.kod_id),
        tutar: Number(r.tutar),
        kullanim_limiti: Number(r.kullanim_limiti),
        kullanim_sayisi: Number(r.kullanim_sayisi),
      }))
    );
  });

  // POST /api/admin/kuponlar - Create a new promotional code
  router.post('/kuponlar', async (req, res) => {
    const body = req.body || {};
    const kod = typeof body.kod === 'string' ? body.kod.trim().toUpperCase() : '';
    const tutar = Number(body.tutar);
    const kullanimLimiti = body.kullanimLimiti !== undefined ? parsePositiveInt(body.kullanimLimiti) : 100;

    if (!/^[A-Z0-9_-]{3,32}$/.test(kod)) {
      throw new HttpError(400, 'Kupon kodu 3–32 karakter (A-Z, 0-9, -, _) olmalıdır.');
    }
    if (!Number.isFinite(tutar) || tutar < 5 || tutar > 1000) {
      throw new HttpError(400, 'Kupon tutarı 5 TL ile 1000 TL arasında olmalıdır.');
    }
    if (!kullanimLimiti || kullanimLimiti > 10000) {
      throw new HttpError(400, 'Kullanım limiti 1 ile 10000 arasında olmalıdır.');
    }

    const inserted = await db.query(
      `INSERT INTO public.promosyon_kodlari (kod, tutar, kullanim_limiti, aktif)
       VALUES ($1, $2, $3, TRUE)
       RETURNING kod_id, kod, tutar, kullanim_limiti, kullanim_sayisi, aktif, olusturulma_zamani`,
      [kod, Number(tutar.toFixed(2)), kullanimLimiti]
    );

    const row = inserted.rows[0];
    if (opsEventLog) {
      opsEventLog.record(
        'coupon:created',
        'info',
        `Yeni promosyon kodu oluşturuldu: ${row.kod} (${formatPriceTL(row.tutar)}, limit ${row.kullanim_limiti}).`,
        { kodId: Number(row.kod_id), kod: row.kod }
      );
    }

    res.status(201).json({
      message: `${row.kod} promosyon kodu oluşturuldu.`,
      kupon: {
        ...row,
        kod_id: Number(row.kod_id),
        tutar: Number(row.tutar),
        kullanim_limiti: Number(row.kullanim_limiti),
        kullanim_sayisi: Number(row.kullanim_sayisi),
      },
    });
  });

  // PATCH /api/admin/kuponlar/:id - Toggle promo code active status
  router.patch('/kuponlar/:id', async (req, res) => {
    const kodId = parsePositiveInt(req.params.id);
    const body = req.body || {};
    if (!kodId) {
      throw new HttpError(400, 'Geçersiz kupon ID.');
    }
    if (typeof body.aktif !== 'boolean') {
      throw new HttpError(400, "'aktif' alanı boolean olmalıdır.");
    }

    const updated = await db.query(
      `UPDATE public.promosyon_kodlari
       SET aktif = $1
       WHERE kod_id = $2
       RETURNING kod_id, kod, tutar, kullanim_limiti, kullanim_sayisi, aktif`,
      [body.aktif, kodId]
    );
    if (updated.rows.length === 0) {
      throw new HttpError(404, 'Promosyon kodu bulunamadı.');
    }

    res.json({
      message: `Promosyon kodu ${body.aktif ? 'aktifleştirildi' : 'pasifleştirildi'}.`,
      kupon: updated.rows[0],
    });
  });

  // GET /api/admin/kullanicilar - List registered users with balances & active status
  router.get('/kullanicilar', async (req, res) => {
    const { rows } = await db.query(`
      SELECT
        U.kullanici_id,
        U.ad_soyad,
        U.eposta,
        U.telefon,
        U.rol,
        U.bakiye,
        U.aktif,
        U.olusturulma_zamani,
        COUNT(K.kiralama_id)::INTEGER AS toplam_surus
      FROM public.kullanici U
      LEFT JOIN public.kiralama K ON K.kullanici_id = U.kullanici_id
      GROUP BY U.kullanici_id
      ORDER BY U.kullanici_id ASC
    `);
    res.json(
      rows.map((u) => ({
        ...u,
        kullanici_id: Number(u.kullanici_id),
        bakiye: Number(u.bakiye),
        bakiye_tl: formatPriceTL(u.bakiye),
        toplam_surus: Number(u.toplam_surus || 0),
      }))
    );
  });

  // PATCH /api/admin/kullanicilar/:id - Suspend/activate user or change role
  router.patch('/kullanicilar/:id', async (req, res) => {
    const targetId = parsePositiveInt(req.params.id);
    const body = req.body || {};
    if (!targetId) {
      throw new HttpError(400, 'Geçersiz Kullanıcı ID.');
    }

    const existing = await db.query(
      'SELECT kullanici_id, ad_soyad, eposta, rol, aktif FROM public.kullanici WHERE kullanici_id = $1',
      [targetId]
    );
    if (existing.rows.length === 0) {
      throw new HttpError(404, 'Kullanıcı bulunamadı.');
    }

    const current = existing.rows[0];
    const nextAktif = typeof body.aktif === 'boolean' ? body.aktif : current.aktif;
    const nextRol =
      body.rol === 'user' || body.rol === 'admin' ? body.rol : current.rol;

    if (targetId === req.user.kullaniciId && (!nextAktif || nextRol !== 'admin')) {
      throw new HttpError(400, 'Kendi admin hesabınızı askıya alamaz veya rolünüzü düşüremezsiniz.');
    }

    const updated = await db.query(
      `UPDATE public.kullanici
       SET aktif = $1, rol = $2
       WHERE kullanici_id = $3
       RETURNING kullanici_id, ad_soyad, eposta, telefon, rol, bakiye, aktif`,
      [nextAktif, nextRol, targetId]
    );

    const row = updated.rows[0];
    if (opsEventLog) {
      opsEventLog.record(
        'admin:user_updated',
        nextAktif ? 'info' : 'warning',
        `Kullanıcı güncellendi: ${row.ad_soyad} (#${targetId}) — Rol: ${row.rol}, Durum: ${row.aktif ? 'Aktif' : 'Askıda'}.`,
        { kullaniciId: targetId, rol: row.rol, aktif: row.aktif }
      );
    }

    res.json({
      message: 'Kullanıcı hesabı güncellendi.',
      kullanici: {
        ...row,
        kullanici_id: Number(row.kullanici_id),
        bakiye: Number(row.bakiye),
      },
    });
  });

  return router;
}

module.exports = createAdminRouter;
