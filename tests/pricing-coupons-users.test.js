const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { hashPassword, signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-pricing-coupons-users-secret-32chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@mail.com', rol: 'user' },
  TEST_ENV
);
const ADMIN_TOKEN = signToken(
  { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', rol: 'admin' },
  TEST_ENV
);

describe('Profile, Password, Promo Codes, Pricing & User Admin', () => {
  it('PATCH /api/auth/profile and POST /api/auth/password update user profile & credentials safely', async () => {
    let currentHash = hashPassword('Demo123!');
    const mockDb = {
      async query(sql, params = []) {
        if (sql.includes('SELECT kullanici_id FROM public.kullanici WHERE telefon')) {
          return { rows: [] };
        }
        if (sql.includes('SET ad_soyad = $1, telefon = $2')) {
          return {
            rows: [
              {
                kullanici_id: 1,
                ad_soyad: params[0],
                eposta: 'ayse@mail.com',
                telefon: params[1],
                rol: 'user',
                bakiye: '150.00',
              },
            ],
          };
        }
        if (sql.includes('SELECT kullanici_id, sifre_hash')) {
          return { rows: [{ kullanici_id: 1, sifre_hash: currentHash }] };
        }
        if (sql.includes('SET sifre_hash = $1')) {
          currentHash = params[0];
          return { rows: [] };
        }
        return { rows: [] };
      },
    };

    const app = createApp({ db: mockDb, env: TEST_ENV });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const profRes = await fetch(`${baseUrl}/api/auth/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
        body: JSON.stringify({ adSoyad: 'Ayşe Demir', telefon: '05559998877' }),
      });
      assert.equal(profRes.status, 200);
      const profBody = await profRes.json();
      assert.equal(profBody.user.adSoyad, 'Ayşe Demir');
      assert.ok(profBody.token);

      // Wrong current password -> 401
      const badPwd = await fetch(`${baseUrl}/api/auth/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
        body: JSON.stringify({ mevcutSifre: 'Wrong123', yeniSifre: 'NewPass123!' }),
      });
      assert.equal(badPwd.status, 401);

      // Valid password change -> 200
      const okPwd = await fetch(`${baseUrl}/api/auth/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
        body: JSON.stringify({ mevcutSifre: 'Demo123!', yeniSifre: 'NewPass123!' }),
      });
      assert.equal(okPwd.status, 200);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('POST /api/cuzdan/kupon credits bonus once and rejects duplicate redemption with 409', async () => {
    let redeemed = false;
    let balance = 150;
    const runQuery = async (sql, params = []) => {
      if (sql.includes('FROM public.promosyon_kodlari')) {
        if (params[0] === 'AMASYA50') {
          return {
            rows: [
              { kod_id: 1, kod: 'AMASYA50', tutar: '50.00', kullanim_limiti: 100, kullanim_sayisi: 0, aktif: true },
            ],
          };
        }
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO public.promosyon_kullanimlari')) {
        if (redeemed) {
          const err = new Error('duplicate');
          err.code = '23505';
          throw err;
        }
        redeemed = true;
        return { rows: [] };
      }
      if (sql.includes('SET bakiye = bakiye + $1')) {
        balance += Number(params[0]);
        return { rows: [{ bakiye: balance.toFixed(2) }] };
      }
      return { rows: [] };
    };

    const mockDb = {
      query: runQuery,
      async getClient() {
        return { query: runQuery, release() {} };
      },
    };

    const app = createApp({ db: mockDb, env: TEST_ENV });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const res1 = await fetch(`${baseUrl}/api/cuzdan/kupon`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
        body: JSON.stringify({ kod: 'amasya50' }),
      });
      assert.equal(res1.status, 201);
      const body1 = await res1.json();
      assert.equal(body1.bakiye, 200);
      assert.equal(body1.bonus, 50);

      const res2 = await fetch(`${baseUrl}/api/cuzdan/kupon`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
        body: JSON.stringify({ kod: 'AMASYA50' }),
      });
      assert.equal(res2.status, 409);

      const notFound = await fetch(`${baseUrl}/api/cuzdan/kupon`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${USER_TOKEN}` },
        body: JSON.stringify({ kod: 'YOKBOYLEKOD' }),
      });
      assert.equal(notFound.status, 404);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('Admin can update pricing, create coupons, and manage users while protected against self-suspension', async () => {
    const users = [
      { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@mail.com', telefon: '05550000001', rol: 'user', bakiye: '150.00', aktif: true },
      { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', telefon: '05550000099', rol: 'admin', bakiye: '150.00', aktif: true },
    ];

    const mockDb = {
      async query(sql, params = []) {
        if (sql.includes('UPDATE public.fiyatlandirmamodelleri')) {
          return {
            rows: [{ model_id: 1, model_adi: 'Standart Scooter Fiyatı', acilis_ucreti: params[0], dakika_ucreti: params[1] }],
          };
        }
        if (sql.includes('INSERT INTO public.promosyon_kodlari')) {
          return {
            rows: [{ kod_id: 3, kod: params[0], tutar: params[1], kullanim_limiti: params[2], kullanim_sayisi: 0, aktif: true }],
          };
        }
        if (sql.includes('SELECT kullanici_id, ad_soyad, eposta, rol, aktif FROM public.kullanici')) {
          return { rows: users.filter((u) => u.kullanici_id === Number(params[0])) };
        }
        if (sql.includes('UPDATE public.kullanici') && sql.includes('SET aktif = $1, rol = $2')) {
          const u = users.find((x) => x.kullanici_id === Number(params[2]));
          u.aktif = params[0];
          u.rol = params[1];
          return { rows: [u] };
        }
        return { rows: [] };
      },
    };

    const app = createApp({ db: mockDb, env: TEST_ENV });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const priceRes = await fetch(`${baseUrl}/api/admin/tarifeler/1`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ acilisUcreti: 40, dakikaUcreti: 8.5 }),
      });
      assert.equal(priceRes.status, 200);
      const priceBody = await priceRes.json();
      assert.equal(priceBody.tarife.acilis_ucreti, 40);

      const couponRes = await fetch(`${baseUrl}/api/admin/kuponlar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ kod: 'YAZ30', tutar: 30, kullanimLimiti: 50 }),
      });
      assert.equal(couponRes.status, 201);
      const couponBody = await couponRes.json();
      assert.equal(couponBody.kupon.kod, 'YAZ30');

      // Admin cannot suspend themselves
      const selfSuspend = await fetch(`${baseUrl}/api/admin/kullanicilar/7`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ aktif: false }),
      });
      assert.equal(selfSuspend.status, 400);

      // Admin can suspend user #1
      const suspendUser = await fetch(`${baseUrl}/api/admin/kullanicilar/1`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ aktif: false }),
      });
      assert.equal(suspendUser.status, 200);
      const susBody = await suspendUser.json();
      assert.equal(susBody.kullanici.aktif, false);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
