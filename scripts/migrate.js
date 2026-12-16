#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config();

const db = require('../src/config/db');

async function runMigrations(migrationsDir = path.join(__dirname, '..', 'db', 'migrations')) {
  const client = await db.getClient();
  const applied = [];

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        version VARCHAR(120) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const files = fs
      .readdirSync(migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .sort();

    const { rows } = await client.query('SELECT version FROM public.schema_migrations');
    const existing = new Set(rows.map((r) => r.version));

    for (const file of files) {
      if (existing.has(file)) {
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO public.schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
        console.log(`Migration uygulandı: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration başarısız (${file}): ${err.message}`, { cause: err });
      }
    }

    if (applied.length === 0) {
      console.log('Veritabanı zaten güncel (bekleyen migration yok).');
    }
    return applied;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  runMigrations()
    .then(async () => {
      await db.close();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error(err.message);
      await db.close();
      process.exit(1);
    });
}

module.exports = { runMigrations };
