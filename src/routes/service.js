const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const { parsePositiveInt } = require('../utils/validation');

const ALLOWED_ISSUE_TYPES = new Set(['batarya', 'fren', 'lastik', 'gps', 'genel']);
const ALLOWED_PRIORITIES = new Set(['dusuk', 'orta', 'kritik']);
const ALLOWED_TICKET_STATUSES = new Set(['acik', 'serviste', 'tamamlandi']);

function createServiceRouter(db, { authenticate, requireRole, realtimeHub = null, opsEventLog = null }) {
  const router = express.Router();
  router.use(authenticate, requireRole('admin'));

  // GET /api/admin/servis - List field service teams and maintenance tickets
  router.get('/', async (req, res) => {
    const [teamsRes, ticketsRes] = await Promise.all([
      db.query(`
        SELECT ekip_id, ekip_adi, uzmanlik, sorumlu_ad, telefon, eposta
        FROM public.servis_ekipleri
        WHERE aktif = TRUE
        ORDER BY ekip_id ASC
      `),
      db.query(`
        SELECT
          ST.talep_id,
          ST.arac_id,
          A.model AS arac_model,
          AT.tur_adi AS arac_turu,
          A.durum AS arac_durum,
          A.batarya_seviyesi,
          ST.ekip_id,
          SE.ekip_adi,
          SE.sorumlu_ad AS ekip_sorumlu,
          SE.telefon AS ekip_telefon,
          SE.eposta AS ekip_eposta,
          ST.ariza_tipi,
          ST.oncelik,
          ST.durum,
          ST.aciklama,
          ST.olusturulma_zamani,
          ST.tamamlanma_zamani
        FROM public.servis_talepleri ST
        JOIN public.arac A ON ST.arac_id = A.arac_id
        JOIN public.aracturu AT ON A.tur_id = AT.tur_id
        LEFT JOIN public.servis_ekipleri SE ON ST.ekip_id = SE.ekip_id
        ORDER BY
          CASE ST.durum WHEN 'acik' THEN 1 WHEN 'serviste' THEN 2 ELSE 3 END,
          CASE ST.oncelik WHEN 'kritik' THEN 1 WHEN 'orta' THEN 2 ELSE 3 END,
          ST.olusturulma_zamani DESC
        LIMIT 50
      `),
    ]);

    res.json({
      ekipler: teamsRes.rows,
      talepler: ticketsRes.rows,
    });
  });

  // POST /api/admin/servis/talepler - Create a service ticket and move vehicle to 'bakim'
  router.post('/talepler', async (req, res) => {
    const body = req.body || {};
    const aracId = parsePositiveInt(body.aracId);
    const ekipId = body.ekipId !== undefined && body.ekipId !== null && body.ekipId !== ''
      ? parsePositiveInt(body.ekipId)
      : null;
    const arizaTipi = typeof body.arizaTipi === 'string' ? body.arizaTipi.trim() : 'genel';
    const oncelik = typeof body.oncelik === 'string' ? body.oncelik.trim() : 'orta';
    const aciklama = typeof body.aciklama === 'string' ? body.aciklama.trim().slice(0, 300) : '';

    if (!aracId) {
      throw new HttpError(400, 'Geçerli bir Araç ID gereklidir.');
    }
    if (body.ekipId !== undefined && body.ekipId !== null && body.ekipId !== '' && !ekipId) {
      throw new HttpError(400, 'Geçersiz servis ekibi seçimi.');
    }
    if (!ALLOWED_ISSUE_TYPES.has(arizaTipi)) {
      throw new HttpError(400, 'Geçersiz arıza tipi.');
    }
    if (!ALLOWED_PRIORITIES.has(oncelik)) {
      throw new HttpError(400, 'Geçersiz öncelik seviyesi.');
    }

    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      const vehicleRes = await client.query(
        'SELECT arac_id, model, durum FROM public.arac WHERE arac_id = $1 FOR UPDATE',
        [aracId]
      );
      if (vehicleRes.rows.length === 0) {
        throw new HttpError(404, 'Araç bulunamadı.');
      }
      if (vehicleRes.rows[0].durum === 'kiralandi') {
        throw new HttpError(409, 'Aktif sürüşteki araç için servis kaydı açılamaz. Önce sürüşü sonlandırın.');
      }

      const inserted = await client.query(
        `INSERT INTO public.servis_talepleri (arac_id, ekip_id, ariza_tipi, oncelik, durum, aciklama)
         VALUES ($1, $2, $3, $4, 'acik', $5)
         RETURNING talep_id, arac_id, ekip_id, ariza_tipi, oncelik, durum, aciklama, olusturulma_zamani`,
        [aracId, ekipId, arizaTipi, oncelik, aciklama || null]
      );

      await client.query(
        "UPDATE public.arac SET durum = 'bakim', rezerve_kullanici_id = NULL, rezerve_bitis_zamani = NULL WHERE arac_id = $1",
        [aracId]
      );
      await client.query('COMMIT');

      const ticket = inserted.rows[0];
      const model = vehicleRes.rows[0].model;

      if (opsEventLog) {
        opsEventLog.record(
          'service:created',
          oncelik === 'kritik' ? 'danger' : 'warning',
          `Servis talebi #${ticket.talep_id}: ${model} (#${aracId}) — ${arizaTipi} (${oncelik})`,
          { talepId: Number(ticket.talep_id), aracId }
        );
      }
      if (realtimeHub) {
        realtimeHub.broadcast('fleet:updated', { action: 'service_created', aracId });
      }

      res.status(201).json({
        message: 'Servis talebi oluşturuldu ve araç bakıma alındı.',
        talep: ticket,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // PATCH /api/admin/servis/talepler/:id - Update service ticket status (completing releases vehicle)
  router.patch('/talepler/:id', async (req, res) => {
    const talepId = parsePositiveInt(req.params.id);
    const body = req.body || {};
    const yeniDurum = typeof body.durum === 'string' ? body.durum.trim() : '';
    const sarjEt = body.sarjEt === true;

    if (!talepId) {
      throw new HttpError(400, 'Geçersiz talep ID.');
    }
    if (!ALLOWED_TICKET_STATUSES.has(yeniDurum)) {
      throw new HttpError(400, "Talep durumu 'acik', 'serviste' veya 'tamamlandi' olmalıdır.");
    }

    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      const ticketRes = await client.query(
        `SELECT ST.talep_id, ST.arac_id, ST.durum, A.model, AT.tur_adi
         FROM public.servis_talepleri ST
         JOIN public.arac A ON ST.arac_id = A.arac_id
         JOIN public.aracturu AT ON A.tur_id = AT.tur_id
         WHERE ST.talep_id = $1
         FOR UPDATE OF ST`,
        [talepId]
      );

      if (ticketRes.rows.length === 0) {
        throw new HttpError(404, 'Servis talebi bulunamadı.');
      }

      const current = ticketRes.rows[0];
      const updated = await client.query(
        `UPDATE public.servis_talepleri
         SET durum = $1,
             tamamlanma_zamani = CASE WHEN $1 = 'tamamlandi' THEN CURRENT_TIMESTAMP ELSE NULL END
         WHERE talep_id = $2
         RETURNING talep_id, arac_id, ekip_id, ariza_tipi, oncelik, durum, aciklama, tamamlanma_zamani`,
        [yeniDurum, talepId]
      );

      let vehicleReleased = false;
      if (yeniDurum === 'tamamlandi') {
        const remainingOpen = await client.query(
          `SELECT COUNT(*)::INTEGER AS cnt
           FROM public.servis_talepleri
           WHERE arac_id = $1 AND durum <> 'tamamlandi'`,
          [current.arac_id]
        );

        if (Number(remainingOpen.rows[0].cnt) === 0) {
          if (sarjEt && current.tur_adi === 'Scooter') {
            await client.query(
              "UPDATE public.arac SET durum = 'bos', batarya_seviyesi = 100.00 WHERE arac_id = $1",
              [current.arac_id]
            );
          } else {
            await client.query("UPDATE public.arac SET durum = 'bos' WHERE arac_id = $1", [
              current.arac_id,
            ]);
          }
          vehicleReleased = true;
        }
      }

      await client.query('COMMIT');

      if (opsEventLog) {
        opsEventLog.record(
          'service:updated',
          yeniDurum === 'tamamlandi' ? 'success' : 'info',
          yeniDurum === 'tamamlandi'
            ? `Servis #${talepId} tamamlandı: ${current.model} (#${current.arac_id}) tekrar hizmette.`
            : `Servis #${talepId} durumu '${yeniDurum}' olarak güncellendi (${current.model}).`,
          { talepId, aracId: Number(current.arac_id), durum: yeniDurum }
        );
      }
      if (realtimeHub) {
        realtimeHub.broadcast('fleet:updated', {
          action: 'service_updated',
          aracId: Number(current.arac_id),
        });
      }

      res.json({
        message:
          yeniDurum === 'tamamlandi' && vehicleReleased
            ? 'Servis tamamlandı ve araç tekrar müsait duruma alındı.'
            : `Servis talebi '${yeniDurum}' olarak güncellendi.`,
        talep: updated.rows[0],
        vehicleReleased,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  return router;
}

module.exports = createServiceRouter;
