const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const { formatPriceTL } = require('../utils/validation');

function createWalletRouter(db, { authenticate }) {
  const router = express.Router();

  // GET /api/cuzdan - Authenticated user's wallet balance and recent transactions
  router.get('/', authenticate, async (req, res) => {
    const userRes = await db.query(
      'SELECT bakiye FROM public.kullanici WHERE kullanici_id = $1',
      [req.user.kullaniciId]
    );
    if (userRes.rows.length === 0) {
      throw new HttpError(404, 'Kullanıcı bulunamadı.');
    }

    const txRes = await db.query(
      `SELECT islem_id, kiralama_id, islem_tipi, tutar, aciklama, olusturulma_zamani
       FROM public.cuzdan_islemleri
       WHERE kullanici_id = $1
       ORDER BY olusturulma_zamani DESC
       LIMIT 20`,
      [req.user.kullaniciId]
    );

    const bakiye = Number(userRes.rows[0].bakiye);
    res.json({
      bakiye,
      bakiye_tl: formatPriceTL(bakiye),
      islemler: txRes.rows.map((tx) => ({
        ...tx,
        tutar: Number(tx.tutar),
        tutar_tl: formatPriceTL(tx.tutar),
      })),
    });
  });

  // POST /api/cuzdan/yukle - Top up virtual wallet balance atomically
  router.post('/yukle', authenticate, async (req, res) => {
    const body = req.body || {};
    const tutar = Number(body.tutar);

    if (!Number.isFinite(tutar) || tutar < 10 || tutar > 5000) {
      throw new HttpError(400, 'Yükleme tutarı 10 TL ile 5000 TL arasında olmalıdır.');
    }

    const roundedAmount = Number(tutar.toFixed(2));
    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      const updatedUser = await client.query(
        `UPDATE public.kullanici
         SET bakiye = bakiye + $1
         WHERE kullanici_id = $2
         RETURNING bakiye`,
        [roundedAmount, req.user.kullaniciId]
      );

      if (updatedUser.rows.length === 0) {
        throw new HttpError(404, 'Kullanıcı bulunamadı.');
      }

      const tx = await client.query(
        `INSERT INTO public.cuzdan_islemleri (kullanici_id, islem_tipi, tutar, aciklama)
         VALUES ($1, 'yukleme', $2, $3)
         RETURNING islem_id, islem_tipi, tutar, aciklama, olusturulma_zamani`,
        [req.user.kullaniciId, roundedAmount, 'Sanal cüzdan bakiye yüklemesi']
      );

      await client.query('COMMIT');

      const yeniBakiye = Number(updatedUser.rows[0].bakiye);
      res.status(201).json({
        message: `${formatPriceTL(roundedAmount)} bakiyenize eklendi.`,
        bakiye: yeniBakiye,
        bakiye_tl: formatPriceTL(yeniBakiye),
        islem: tx.rows[0],
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // POST /api/cuzdan/kupon - Redeem a promotional coupon code once per user
  router.post('/kupon', authenticate, async (req, res) => {
    const body = req.body || {};
    const rawCode = typeof body.kod === 'string' ? body.kod.trim().toUpperCase() : '';
    if (!/^[A-Z0-9_-]{3,32}$/.test(rawCode)) {
      throw new HttpError(400, 'Geçerli bir promosyon kodu giriniz (3–32 harf/rakam).');
    }

    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      const codeRes = await client.query(
        `SELECT kod_id, kod, tutar, kullanim_limiti, kullanim_sayisi, aktif
         FROM public.promosyon_kodlari
         WHERE kod = $1
         FOR UPDATE`,
        [rawCode]
      );
      if (codeRes.rows.length === 0) {
        throw new HttpError(404, 'Promosyon kodu bulunamadı.');
      }

      const promo = codeRes.rows[0];
      if (!promo.aktif) {
        throw new HttpError(409, 'Bu promosyon kodu artık aktif değil.');
      }
      if (Number(promo.kullanim_sayisi) >= Number(promo.kullanim_limiti)) {
        throw new HttpError(409, 'Bu promosyon kodunun kullanım limiti dolmuştur.');
      }

      const bonusAmount = Number(Number(promo.tutar).toFixed(2));

      try {
        await client.query(
          `INSERT INTO public.promosyon_kullanimlari (kod_id, kullanici_id, tutar)
           VALUES ($1, $2, $3)`,
          [Number(promo.kod_id), req.user.kullaniciId, bonusAmount]
        );
      } catch (dupErr) {
        if (dupErr && dupErr.code === '23505') {
          throw new HttpError(409, 'Bu promosyon kodunu daha önce kullandınız.');
        }
        throw dupErr;
      }

      await client.query(
        'UPDATE public.promosyon_kodlari SET kullanim_sayisi = kullanim_sayisi + 1 WHERE kod_id = $1',
        [Number(promo.kod_id)]
      );

      const updatedUser = await client.query(
        `UPDATE public.kullanici
         SET bakiye = bakiye + $1
         WHERE kullanici_id = $2
         RETURNING bakiye`,
        [bonusAmount, req.user.kullaniciId]
      );
      if (updatedUser.rows.length === 0) {
        throw new HttpError(404, 'Kullanıcı bulunamadı.');
      }

      await client.query(
        `INSERT INTO public.cuzdan_islemleri (kullanici_id, islem_tipi, tutar, aciklama)
         VALUES ($1, 'yukleme', $2, $3)`,
        [req.user.kullaniciId, bonusAmount, `Promosyon kodu: ${promo.kod}`]
      );

      await client.query('COMMIT');

      const yeniBakiye = Number(updatedUser.rows[0].bakiye);
      res.status(201).json({
        message: `${promo.kod} kodu uygulandı! ${formatPriceTL(bonusAmount)} bakiyenize eklendi.`,
        kod: promo.kod,
        bonus: bonusAmount,
        bonus_tl: formatPriceTL(bonusAmount),
        bakiye: yeniBakiye,
        bakiye_tl: formatPriceTL(yeniBakiye),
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

module.exports = createWalletRouter;
