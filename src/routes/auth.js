const express = require('express');
const { HttpError } = require('../middleware/errorHandler');
const { normalizeEmail, normalizeName, normalizePhone } = require('../utils/validation');
const { hashPassword, verifyPassword, signToken, validatePassword } = require('../utils/auth');

function toPublicUser(row) {
  const user = {
    kullaniciId: Number(row.kullanici_id),
    adSoyad: row.ad_soyad,
    eposta: row.eposta,
    telefon: row.telefon,
    rol: row.rol || 'user',
  };
  if (row.bakiye !== undefined && row.bakiye !== null) {
    user.bakiye = Number(row.bakiye);
  }
  return user;
}

function createAuthRouter(db, { authenticate, env = process.env }) {
  const router = express.Router();

  // POST /api/auth/register
  router.post('/register', async (req, res) => {
    const body = req.body || {};
    const adSoyad = normalizeName(body.adSoyad ?? body.userName);
    const eposta = normalizeEmail(body.eposta ?? body.userEmail);
    const telefon = normalizePhone(body.telefon ?? body.userPhone);
    const sifre = validatePassword(body.sifre ?? body.password);

    if (!adSoyad) {
      throw new HttpError(400, 'En az 2 karakterli geçerli bir ad soyad gereklidir.');
    }
    if (!eposta) {
      throw new HttpError(400, 'Geçerli bir e-posta adresi gereklidir.');
    }
    if (!telefon) {
      throw new HttpError(400, 'Geçerli bir 11 haneli telefon numarası (05XXXXXXXXX) gereklidir.');
    }
    if (!sifre) {
      throw new HttpError(400, 'Şifre en az 6 karakter olmalıdır.');
    }

    const existing = await db.query(
      'SELECT eposta, telefon FROM public.kullanici WHERE eposta = $1 OR telefon = $2',
      [eposta, telefon]
    );

    if (existing.rows.length > 0) {
      if (existing.rows.some((r) => r.eposta === eposta)) {
        throw new HttpError(409, 'Bu e-posta adresi zaten kayıtlı.');
      }
      throw new HttpError(409, 'Bu telefon numarası zaten kayıtlı.');
    }

    const sifreHash = hashPassword(sifre);
    const inserted = await db.query(
      `INSERT INTO public.kullanici (ad_soyad, eposta, telefon, sifre_hash, rol)
       VALUES ($1, $2, $3, $4, 'user')
       RETURNING kullanici_id, ad_soyad, eposta, telefon, rol, bakiye`,
      [adSoyad, eposta, telefon, sifreHash]
    );

    const userRow = inserted.rows[0];
    const token = signToken(userRow, env);

    res.status(201).json({
      message: 'Kayıt başarılı.',
      token,
      user: toPublicUser(userRow),
    });
  });

  // POST /api/auth/login
  router.post('/login', async (req, res) => {
    const body = req.body || {};
    const eposta = normalizeEmail(body.eposta ?? body.userEmail);
    const sifre = typeof (body.sifre ?? body.password) === 'string' ? (body.sifre ?? body.password) : '';

    if (!eposta || !sifre) {
      throw new HttpError(400, 'E-posta ve şifre gereklidir.');
    }

    const result = await db.query(
      'SELECT kullanici_id, ad_soyad, eposta, telefon, sifre_hash, rol, bakiye, aktif FROM public.kullanici WHERE eposta = $1',
      [eposta]
    );

    if (result.rows.length === 0 || !verifyPassword(sifre, result.rows[0].sifre_hash)) {
      throw new HttpError(401, 'E-posta veya şifre hatalı.');
    }

    const userRow = result.rows[0];
    if (userRow.aktif === false) {
      throw new HttpError(403, 'Hesabınız operatör tarafından askıya alınmıştır.');
    }

    const token = signToken(userRow, env);

    res.json({
      message: 'Giriş başarılı.',
      token,
      user: toPublicUser(userRow),
    });
  });

  // GET /api/auth/me
  router.get('/me', authenticate, async (req, res) => {
    const result = await db.query(
      'SELECT kullanici_id, ad_soyad, eposta, telefon, rol, bakiye, aktif FROM public.kullanici WHERE kullanici_id = $1',
      [req.user.kullaniciId]
    );

    if (result.rows.length === 0) {
      throw new HttpError(404, 'Kullanıcı bulunamadı.');
    }
    if (result.rows[0].aktif === false) {
      throw new HttpError(403, 'Hesabınız askıya alınmıştır.');
    }

    res.json({ user: toPublicUser(result.rows[0]) });
  });

  // PATCH /api/auth/profile - Update current user's name and phone
  router.patch('/profile', authenticate, async (req, res) => {
    const body = req.body || {};
    const adSoyad = normalizeName(body.adSoyad);
    const telefon = normalizePhone(body.telefon);

    if (!adSoyad) {
      throw new HttpError(400, 'En az 2 karakterli geçerli bir ad soyad gereklidir.');
    }
    if (!telefon) {
      throw new HttpError(400, 'Geçerli bir 11 haneli telefon numarası (05XXXXXXXXX) gereklidir.');
    }

    const dupPhone = await db.query(
      'SELECT kullanici_id FROM public.kullanici WHERE telefon = $1 AND kullanici_id <> $2',
      [telefon, req.user.kullaniciId]
    );
    if (dupPhone.rows.length > 0) {
      throw new HttpError(409, 'Bu telefon numarası başka bir hesaba kayıtlı.');
    }

    const updated = await db.query(
      `UPDATE public.kullanici
       SET ad_soyad = $1, telefon = $2
       WHERE kullanici_id = $3
       RETURNING kullanici_id, ad_soyad, eposta, telefon, rol, bakiye`,
      [adSoyad, telefon, req.user.kullaniciId]
    );
    if (updated.rows.length === 0) {
      throw new HttpError(404, 'Kullanıcı bulunamadı.');
    }

    const userRow = updated.rows[0];
    const token = signToken(userRow, env);

    res.json({
      message: 'Profil bilgileriniz güncellendi.',
      token,
      user: toPublicUser(userRow),
    });
  });

  // POST /api/auth/password - Change current user's password
  router.post('/password', authenticate, async (req, res) => {
    const body = req.body || {};
    const mevcutSifre = typeof body.mevcutSifre === 'string' ? body.mevcutSifre : '';
    const yeniSifre = validatePassword(body.yeniSifre);

    if (!mevcutSifre) {
      throw new HttpError(400, 'Mevcut şifrenizi girmelisiniz.');
    }
    if (!yeniSifre) {
      throw new HttpError(400, 'Yeni şifre en az 6 karakter olmalıdır.');
    }
    if (mevcutSifre === yeniSifre) {
      throw new HttpError(400, 'Yeni şifre mevcut şifreden farklı olmalıdır.');
    }

    const userRes = await db.query(
      'SELECT kullanici_id, sifre_hash FROM public.kullanici WHERE kullanici_id = $1',
      [req.user.kullaniciId]
    );
    if (userRes.rows.length === 0) {
      throw new HttpError(404, 'Kullanıcı bulunamadı.');
    }
    if (!verifyPassword(mevcutSifre, userRes.rows[0].sifre_hash)) {
      throw new HttpError(401, 'Mevcut şifreniz hatalı.');
    }

    const newHash = hashPassword(yeniSifre);
    await db.query('UPDATE public.kullanici SET sifre_hash = $1 WHERE kullanici_id = $2', [
      newHash,
      req.user.kullaniciId,
    ]);

    res.json({ message: 'Şifreniz başarıyla güncellendi.' });
  });

  return router;
}

module.exports = createAuthRouter;
