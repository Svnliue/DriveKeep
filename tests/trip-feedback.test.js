const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-trip-feedback-secret-key-32-chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@mail.com', rol: 'user' },
  TEST_ENV
);
const OTHER_USER_TOKEN = signToken(
  { kullanici_id: 2, ad_soyad: 'Mehmet Öztürk', eposta: 'mehmet@mail.com', rol: 'user' },
  TEST_ENV
);

describe('PostGIS Trip Distance & Rider Feedback (/api/kiralamalar)', () => {
  it('POST /api/kiralamalar/bitir computes PostGIS ST_Length distance and average speed', async () => {
    const queries = [];
    const runQuery = async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('SELECT kiralama_id, arac_id, kullanici_id, bitis_zamani')) {
        return { rows: [{ kiralama_id: 10, arac_id: 1, kullanici_id: 1, bitis_zamani: null }] };
      }
      if (sql.includes('SET bitis_zamani = CURRENT_TIMESTAMP')) {
        return {
          rows: [
            {
              kiralama_id: 10,
              arac_id: 1,
              kullanici_id: 1,
              baslangic_zamani: '2026-12-20T10:00:00.000Z',
              bitis_zamani: '2026-12-20T10:15:00.000Z',
              toplam_ucret: '140.00',
            },
          ],
        };
      }
      if (sql.includes('ST_Length')) {
        return { rows: [{ mesafe_metre: '2500.00' }] };
      }
      if (sql.includes('SELECT bakiye FROM public.kullanici')) {
        return { rows: [{ bakiye: '300.00' }] };
      }
      if (sql.includes('UPDATE public.kullanici')) {
        return { rows: [{ bakiye: '160.00' }] };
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
      const res = await fetch(`${baseUrl}/api/kiralamalar/bitir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ kiralamaId: 10, aracId: 1 }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.mesafeMetre, 2500);
      assert.equal(body.ortalamaHizKmh, 10);
      assert.ok(queries.some((q) => q.sql.includes('SET mesafe_metre = $1')));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('POST /api/kiralamalar/:id/degerlendir saves rating, blocks non-owner, and auto-opens maintenance ticket on defect', async () => {
    const tickets = [];
    const vehicleUpdates = [];
    let rated = false;

    const runQuery = async (sql, params = []) => {
      if (sql.includes('SELECT kiralama_id, arac_id, kullanici_id, bitis_zamani')) {
        return {
          rows: [
            {
              kiralama_id: 10,
              arac_id: 5,
              kullanici_id: 1,
              bitis_zamani: '2026-12-20T10:15:00.000Z',
            },
          ],
        };
      }
      if (sql.includes('INSERT INTO public.surus_degerlendirmeleri')) {
        if (rated) {
          const dupErr = new Error('duplicate');
          dupErr.code = '23505';
          throw dupErr;
        }
        rated = true;
        return {
          rows: [
            {
              degerlendirme_id: 1,
              kiralama_id: params[0],
              arac_id: params[2],
              puan: params[3],
              yorum: params[4],
              ariza_tipi: params[5],
            },
          ],
        };
      }
      if (sql.includes('FROM public.servis_ekipleri')) {
        return { rows: [{ ekip_id: 1 }] };
      }
      if (sql.includes('INSERT INTO public.servis_talepleri')) {
        const ticket = {
          talep_id: 99,
          arac_id: params[0],
          ekip_id: params[1],
          ariza_tipi: params[2],
          oncelik: params[3],
          durum: 'acik',
        };
        tickets.push(ticket);
        return { rows: [ticket] };
      }
      if (sql.includes("SET durum = 'bakim'")) {
        vehicleUpdates.push(params[0]);
        return { rows: [] };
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
      // Another user cannot rate someone else's rental
      const forbidden = await fetch(`${baseUrl}/api/kiralamalar/10/degerlendir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${OTHER_USER_TOKEN}`,
        },
        body: JSON.stringify({ puan: 5 }),
      });
      assert.equal(forbidden.status, 403);

      // Invalid stars -> 400
      const badStars = await fetch(`${baseUrl}/api/kiralamalar/10/degerlendir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ puan: 9 }),
      });
      assert.equal(badStars.status, 400);

      // Valid rating + brake issue report -> 201 + auto critical ticket + vehicle moved to bakim
      const ok = await fetch(`${baseUrl}/api/kiralamalar/10/degerlendir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ puan: 3, arizaTipi: 'fren', yorum: 'Arka fren biraz gevşek' }),
      });
      assert.equal(ok.status, 201);
      const body = await ok.json();
      assert.equal(body.degerlendirme.puan, 3);
      assert.equal(body.servisTalebi.ariza_tipi, 'fren');
      assert.equal(body.servisTalebi.oncelik, 'kritik');
      assert.equal(tickets.length, 1);
      assert.deepEqual(vehicleUpdates, [5]);

      // Duplicate rating -> 409
      const dup = await fetch(`${baseUrl}/api/kiralamalar/10/degerlendir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${USER_TOKEN}`,
        },
        body: JSON.stringify({ puan: 5 }),
      });
      assert.equal(dup.status, 409);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
