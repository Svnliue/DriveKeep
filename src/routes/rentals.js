const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const {
  parsePositiveInt,
  normalizeEmail,
  normalizePhone,
  normalizeName,
  validateDriveMode,
  calculateDurationMinutes,
  formatPriceTL,
} = require('../utils/validation');

function createRentalsRouter(db) {
  const router = express.Router();

  // GET /api/kiralamalar/aktif - Active rentals via database view
  router.get('/aktif', async (req, res) => {
    const { rows } = await db.query('SELECT * FROM public.aktif_kiralama_ozet');

    const result = rows.map((rental) => ({
      ...rental,
      tahmini_fiyat: formatPriceTL(rental.tahmini_fiyat),
      sure_dakika: calculateDurationMinutes(rental.sure_saniye),
    }));

    res.json(result);
  });

  // GET /api/kiralamalar/gecmis - Completed rentals history
  router.get('/gecmis', async (req, res) => {
    let limit = 50;
    if (req.query.limit !== undefined) {
      const parsedLimit = parsePositiveInt(req.query.limit);
      if (!parsedLimit || parsedLimit > 200) {
        throw new HttpError(400, 'limit parametresi 1 ile 200 arasında tam sayı olmalıdır.');
      }
      limit = parsedLimit;
    }

    const sqlQuery = `
      SELECT
        K.kiralama_id,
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
      WHERE K.bitis_zamani IS NOT NULL
      ORDER BY K.bitis_zamani DESC
      LIMIT $1;
    `;

    const { rows } = await db.query(sqlQuery, [limit]);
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

  // POST /api/kiralamalar/baslat - Start a rental atomically inside a transaction
  router.post('/baslat', async (req, res) => {
    const body = req.body || {};
    const aracId = parsePositiveInt(body.aracId);
    const email = normalizeEmail(body.userEmail);
    const surusModu = validateDriveMode(body.surusModu);

    if (!aracId) {
      throw new HttpError(400, 'Geçerli bir Araç ID gereklidir.');
    }
    if (!email) {
      throw new HttpError(400, 'Geçerli bir e-posta adresi gereklidir.');
    }
    if (!surusModu) {
      throw new HttpError(400, 'Geçersiz sürüş modu. Eko, Standart veya Spor seçiniz.');
    }

    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      const userByEmail = await client.query(
        'SELECT kullanici_id FROM public.kullanici WHERE eposta = $1',
        [email]
      );

      let kullaniciId;
      if (userByEmail.rows.length > 0) {
        kullaniciId = userByEmail.rows[0].kullanici_id;
      } else {
        const userName = normalizeName(body.userName);
        const userPhone = normalizePhone(body.userPhone);

        if (!userName) {
          throw new HttpError(400, 'Yeni kullanıcı için en az 2 karakterli ad soyad gereklidir.');
        }
        if (!userPhone) {
          throw new HttpError(400, 'Geçerli bir 11 haneli telefon numarası (05XXXXXXXXX) gereklidir.');
        }

        const userByPhone = await client.query(
          'SELECT kullanici_id FROM public.kullanici WHERE telefon = $1',
          [userPhone]
        );
        if (userByPhone.rows.length > 0) {
          throw new HttpError(409, 'Bu telefon numarası başka bir e-posta adresi ile kayıtlı.');
        }

        const newUser = await client.query(
          `INSERT INTO public.kullanici (ad_soyad, eposta, telefon)
           VALUES ($1, $2, $3)
           RETURNING kullanici_id`,
          [userName, email, userPhone]
        );
        kullaniciId = newUser.rows[0].kullanici_id;
      }

      const procResult = await client.query(
        'CALL public.kiralama_baslat_proseduru($1, $2, $3, NULL)',
        [kullaniciId, aracId, surusModu]
      );

      const kiralamaId = procResult.rows[0] ? Number(procResult.rows[0].p_kiralama_id) : null;

      await client.query('COMMIT');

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

  // POST /api/kiralamalar/bitir - End an active rental (trigger calculates fee & releases vehicle)
  router.post('/bitir', async (req, res) => {
    const body = req.body || {};
    const kiralamaId = parsePositiveInt(body.kiralamaId);
    const aracId = body.aracId !== undefined ? parsePositiveInt(body.aracId) : null;

    if (!kiralamaId) {
      throw new HttpError(400, 'Geçerli bir Kiralama ID gereklidir.');
    }
    if (body.aracId !== undefined && !aracId) {
      throw new HttpError(400, 'Geçersiz Araç ID.');
    }

    const queryText = aracId
      ? `UPDATE public.kiralama
         SET bitis_zamani = CURRENT_TIMESTAMP
         WHERE kiralama_id = $1 AND arac_id = $2 AND bitis_zamani IS NULL
         RETURNING kiralama_id, arac_id, baslangic_zamani, bitis_zamani, toplam_ucret`
      : `UPDATE public.kiralama
         SET bitis_zamani = CURRENT_TIMESTAMP
         WHERE kiralama_id = $1 AND bitis_zamani IS NULL
         RETURNING kiralama_id, arac_id, baslangic_zamani, bitis_zamani, toplam_ucret`;

    const params = aracId ? [kiralamaId, aracId] : [kiralamaId];
    const updateRental = await db.query(queryText, params);

    if (updateRental.rows.length === 0) {
      const existing = await db.query(
        'SELECT kiralama_id, arac_id, bitis_zamani FROM public.kiralama WHERE kiralama_id = $1',
        [kiralamaId]
      );
      if (existing.rows.length === 0) {
        throw new HttpError(404, 'Kiralama kaydı bulunamadı.');
      }
      if (aracId && Number(existing.rows[0].arac_id) !== aracId) {
        throw new HttpError(400, 'Belirtilen Araç ID bu kiralama kaydı ile eşleşmiyor.');
      }
      throw new HttpError(409, 'Bu kiralama zaten sonlandırılmış.');
    }

    const rentalData = updateRental.rows[0];
    const sureSaniye = Math.floor(
      (new Date(rentalData.bitis_zamani) - new Date(rentalData.baslangic_zamani)) / 1000
    );
    const sureDakika = calculateDurationMinutes(sureSaniye);

    res.json({
      message: 'Kiralama başarıyla bitirildi.',
      kiralamaId: Number(rentalData.kiralama_id),
      aracId: Number(rentalData.arac_id),
      sureDakika,
      toplamUcret:
        rentalData.toplam_ucret !== null && rentalData.toplam_ucret !== undefined
          ? formatPriceTL(rentalData.toplam_ucret)
          : null,
      baslangic_zamani: rentalData.baslangic_zamani,
      bitis_zamani: rentalData.bitis_zamani,
    });
  });

  return router;
}

module.exports = createRentalsRouter;
