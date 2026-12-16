const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { signToken } = require('../src/utils/auth');

const TEST_ENV = {
  CORS_ORIGIN: '*',
  JWT_SECRET: 'test-openapi-admin-secret-at-least-32-chars',
};

const USER_TOKEN = signToken(
  { kullanici_id: 1, ad_soyad: 'Ayşe Yılmaz', eposta: 'ayse@mail.com', rol: 'user' },
  TEST_ENV
);
const ADMIN_TOKEN = signToken(
  { kullanici_id: 7, ad_soyad: 'Admin', eposta: 'admin@drivekeep.local', rol: 'admin' },
  TEST_ENV
);

describe('OpenAPI 3.0 Specification & Admin-Only Swagger UI (/api/docs)', () => {
  it('blocks guest (401) and non-admin (403) on /api/openapi.json, allows admin (200)', async () => {
    const app = createApp({
      db: { async query() { return { rows: [] }; } },
      env: TEST_ENV,
    });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const guestRes = await fetch(`${baseUrl}/api/openapi.json`);
      assert.equal(guestRes.status, 401);

      const userRes = await fetch(`${baseUrl}/api/openapi.json`, {
        headers: { Authorization: `Bearer ${USER_TOKEN}` },
      });
      assert.equal(userRes.status, 403);

      const adminRes = await fetch(`${baseUrl}/api/openapi.json`, {
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(adminRes.status, 200);
      const spec = await adminRes.json();
      assert.equal(spec.openapi, '3.0.3');
      assert.ok(spec.paths['/api/araclar/konum']);
      assert.ok(spec.paths['/api/admin/bolgeler']);
      assert.ok(spec.paths['/api/admin/analitik']);
      assert.ok(spec.components.securitySchemes.bearerAuth);

      const docsRes = await fetch(`${baseUrl}/api/docs`);
      assert.equal(docsRes.status, 200);
      const html = await docsRes.text();
      assert.ok(html.includes('swagger-ui'));
      assert.ok(html.includes('/api/openapi.json'));
      assert.ok(html.includes('drivekeep_token'));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
