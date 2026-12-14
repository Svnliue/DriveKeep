const { Pool } = require('pg');

function createPoolConfig(env = process.env) {
  if (env.DATABASE_URL) {
    return {
      connectionString: env.DATABASE_URL,
      ssl: env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
    };
  }

  return {
    host: env.DB_HOST || 'localhost',
    port: Number(env.DB_PORT) || 5432,
    database: env.DB_NAME || 'drivekeep_db',
    user: env.DB_USER || 'drivekeep_app',
    password: env.DB_PASSWORD || '',
    ssl: env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  };
}

let pool = null;

function getPool() {
  if (!pool) {
    pool = new Pool(createPoolConfig());
    pool.on('error', (err) => {
      console.error('Beklenmeyen PostgreSQL bağlantı havuzu hatası:', err.message);
    });
  }
  return pool;
}

module.exports = {
  createPoolConfig,
  query: (text, params) => getPool().query(text, params),
  getClient: () => getPool().connect(),
  close: async () => {
    if (pool) {
      await pool.end();
      pool = null;
    }
  },
};
