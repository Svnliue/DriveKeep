const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

describe('OpenAPI 3.0 Specification & Swagger UI (/api/docs)', () => {
  it('serves valid OpenAPI 3.0.3 JSON and interactive Swagger HTML', async () => {
    const app = createApp({
      db: { async query() { return { rows: [] }; } },
      env: { CORS_ORIGIN: '*' },
    });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const specRes = await fetch(`${baseUrl}/api/openapi.json`);
      assert.equal(specRes.status, 200);
      const spec = await specRes.json();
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
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
