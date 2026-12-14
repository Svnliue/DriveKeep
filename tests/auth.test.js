const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { hashPassword, verifyPassword, signToken, verifyToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-jwt-secret-key-at-least-32-chars',
  JWT_EXPIRES_IN: '1h',
};

async function withServer(db, fn) {
  const app = createApp({ db, env: TEST_ENV });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('Auth utilities', () => {
  it('hashes and verifies passwords with scrypt', () => {
    const hash = hashPassword('Secret123!');
    assert.ok(hash.startsWith('scrypt$'));
    assert.equal(verifyPassword('Secret123!', hash), true);
    assert.equal(verifyPassword('WrongPass', hash), false);
    assert.equal(verifyPassword('Secret123!', 'malformed'), false);
  });

  it('signs and verifies JWT tokens', () => {
    const token = signToken(
      { kullanici_id: 7, ad_soyad: 'Operatör', eposta: 'admin@drivekeep.local', rol: 'admin' },
      TEST_ENV
    );
    const decoded = verifyToken(token, TEST_ENV);
    assert.equal(decoded.kullaniciId, 7);
    assert.equal(decoded.rol, 'admin');
    assert.equal(decoded.eposta, 'admin@drivekeep.local');
  });
});

describe('Auth & RBAC HTTP endpoints', () => {
  it('POST /api/auth/register creates a user and returns JWT token', async () => {
    const db = {
      async query(sql) {
        if (sql.includes('SELECT eposta, telefon')) return { rows: [] };
        if (sql.includes('INSERT INTO public.kullanici')) {
          return {
            rows: [
              {
                kullanici_id: 12,
                ad_soyad: 'Ali Veli',
                eposta: 'ali@example.com',
                telefon: '05551234567',
                rol: 'user',
              },
            ],
          };
        }
        return { rows: [] };
      },
    };

    await withServer(db, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adSoyad: 'ali veli',
          eposta: 'ALI@example.com',
          telefon: '(0555) 123-45-67',
          sifre: 'Parola123',
        }),
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.ok(data.token);
      assert.equal(data.user.rol, 'user');
      assert.equal(data.user.eposta, 'ali@example.com');
    });
  });

  it('POST /api/auth/login verifies password and rejects wrong credentials', async () => {
    const storedHash = hashPassword('Demo123!');
    const db = {
      async query(sql, params) {
        if (sql.includes('FROM public.kullanici WHERE eposta') && params[0] === 'ayse@example.com') {
          return {
            rows: [
              {
                kullanici_id: 1,
                ad_soyad: 'Ayşe Yılmaz',
                eposta: 'ayse@example.com',
                telefon: '05550000001',
                sifre_hash: storedHash,
                rol: 'user',
              },
            ],
          };
        }
        return { rows: [] };
      },
    };

    await withServer(db, async (baseUrl) => {
      const bad = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eposta: 'ayse@example.com', sifre: 'wrong' }),
      });
      assert.equal(bad.status, 401);

      const ok = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eposta: 'ayse@example.com', sifre: 'Demo123!' }),
      });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.ok(body.token);
      assert.equal(body.user.kullaniciId, 1);
    });
  });

  it('enforces 401 for unauthenticated rental calls and 403 when ending another user rental', async () => {
    const db = {
      async query(sql) {
        if (sql.includes('SELECT kiralama_id, arac_id, kullanici_id, bitis_zamani')) {
          return {
            rows: [{ kiralama_id: 5, arac_id: 2, kullanici_id: 2, bitis_zamani: null }],
          };
        }
        if (sql.startsWith('UPDATE public.kiralama')) {
          return {
            rows: [
              {
                kiralama_id: 5,
                arac_id: 2,
                kullanici_id: 2,
                baslangic_zamani: '2026-06-05T10:00:00.000Z',
                bitis_zamani: '2026-06-05T10:10:00.000Z',
                toplam_ucret: '105.00',
              },
            ],
          };
        }
        return { rows: [] };
      },
    };

    const user1Token = signToken(
      { kullanici_id: 1, ad_soyad: 'Ayşe', eposta: 'ayse@example.com', rol: 'user' },
      TEST_ENV
    );
    const adminToken = signToken(
      { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', rol: 'admin' },
      TEST_ENV
    );

    await withServer(db, async (baseUrl) => {
      // Unauthenticated -> 401
      const unauth = await fetch(`${baseUrl}/api/kiralamalar/aktif`);
      assert.equal(unauth.status, 401);

      // User 1 tries to end User 2's rental -> 403
      const forbidden = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user1Token}`,
        },
        body: JSON.stringify({ kiralamaId: 5, aracId: 2 }),
      });
      assert.equal(forbidden.status, 403);

      // Admin can end any rental -> 200
      const allowed = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ kiralamaId: 5, aracId: 2 }),
      });
      assert.equal(allowed.status, 200);
    });
  });
});
