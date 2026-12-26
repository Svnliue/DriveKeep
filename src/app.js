const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const defaultDb = require('./config/db');
const { createAuthMiddleware } = require('./middleware/auth');
const { verifyToken } = require('./utils/auth');
const { createRateLimiter, getClientIp } = require('./middleware/rateLimit');
const { createRealtimeHub } = require('./services/realtimeHub');
const { createOpsEventLog } = require('./services/opsEventLog');
const { createDemoTrafficSimulator } = require('./services/demoTrafficSimulator');
const createAuthRouter = require('./routes/auth');
const createVehiclesRouter = require('./routes/vehicles');
const createRentalsRouter = require('./routes/rentals');
const createMaintenanceRouter = require('./routes/maintenance');
const createZonesRouter = require('./routes/zones');
const createTelemetryRouter = require('./routes/telemetry');
const createWalletRouter = require('./routes/wallet');
const createAdminRouter = require('./routes/admin');
const createServiceRouter = require('./routes/service');
const createAdminZonesRouter = require('./routes/adminZones');
const createAnalyticsRouter = require('./routes/analytics');
const { buildOpenApiSpec, renderSwaggerHtml } = require('./docs/openapi');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

function buildCorsOptions(env = process.env) {
  const rawOrigins = env.CORS_ORIGIN;
  if (!rawOrigins || rawOrigins.trim() === '*') {
    return { origin: true };
  }
  const allowedOrigins = rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return {
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
  };
}

function resolveOptionalStreamUser(req, env) {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  let rawToken = null;
  if (authHeader.startsWith('Bearer ')) {
    rawToken = authHeader.slice(7).trim();
  } else if (typeof req.query.token === 'string' && req.query.token.trim()) {
    rawToken = req.query.token.trim();
  }
  if (!rawToken) {
    return { role: 'guest', userId: null };
  }
  try {
    const decoded = verifyToken(rawToken, env);
    return { role: decoded.rol || 'user', userId: decoded.kullaniciId };
  } catch {
    return { role: 'guest', userId: null };
  }
}

function createApp({
  db = defaultDb,
  env = process.env,
  realtimeHub = createRealtimeHub({
    maxClients: Number(env.SSE_MAX_CLIENTS) || 200,
    maxClientsPerIp: Number(env.SSE_MAX_CLIENTS_PER_IP) || 10,
  }),
  opsEventLog = null,
  demoSimulator = null,
} = {}) {
  const app = express();
  const trustProxy = env.TRUST_PROXY === 'true';
  if (trustProxy) {
    app.set('trust proxy', 1);
  }
  const auth = createAuthMiddleware(env);
  const resolvedOpsLog = opsEventLog || createOpsEventLog({ db, realtimeHub });
  const resolvedDemoSim =
    demoSimulator ||
    createDemoTrafficSimulator({
      db,
      realtimeHub,
      opsEventLog: resolvedOpsLog,
      intervalMs: Number(env.DEMO_TRAFFIC_INTERVAL_MS) || 7000,
    });

  const rateLimitEnabled = env.RATE_LIMIT_DISABLED !== 'true';
  const authLimiter = createRateLimiter({
    windowMs: Number(env.AUTH_RATE_LIMIT_WINDOW_MS) || 60_000,
    max: Number(env.AUTH_RATE_LIMIT_MAX) || 20,
    message: 'Çok fazla giriş/kayıt denemesi yapıldı. Lütfen 1 dakika bekleyin.',
    trustProxy,
    enabled: rateLimitEnabled,
  });
  const walletLimiter = createRateLimiter({
    windowMs: Number(env.WALLET_RATE_LIMIT_WINDOW_MS) || 60_000,
    max: Number(env.WALLET_RATE_LIMIT_MAX) || 15,
    message: 'Çok fazla cüzdan yükleme isteği gönderildi. Lütfen kısa süre bekleyin.',
    trustProxy,
    enabled: rateLimitEnabled,
  });

  app.locals.realtimeHub = realtimeHub;
  app.locals.opsEventLog = resolvedOpsLog;
  app.locals.demoSimulator = resolvedDemoSim;

  // Security headers (CSP disabled for external map tiles & CDN assets;
  // strict-origin-when-cross-origin preserves Referer required by OSM/CARTO tile servers)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );
  app.use(cors(buildCorsOptions(env)));
  app.use(express.json({ limit: '16kb' }));

  // Serve ONLY the public/ directory so backend source, SQL, and .env are never exposed
  const publicDir = path.join(__dirname, '..', 'public');
  app.use(express.static(publicDir));

  // Lightweight health check endpoint
  app.get('/api/health', async (req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({
        status: 'ok',
        database: 'connected',
        sseClients: realtimeHub.clientCount(),
        demoTrafficActive: resolvedDemoSim.isActive(),
      });
    } catch {
      res.status(503).json({ status: 'degraded', database: 'disconnected' });
    }
  });

  // OpenAPI 3.0 specification (Admin-only) & interactive Swagger UI shell
  const openApiSpec = buildOpenApiSpec();
  app.get('/api/openapi.json', auth.authenticate, auth.requireRole('admin'), (req, res) => {
    res.json(openApiSpec);
  });
  app.get('/api/docs', (req, res) => {
    res.type('html').send(renderSwaggerHtml());
  });

  // Real-time Server-Sent Events stream for live fleet updates (role-scoped + per-IP cap)
  app.get('/api/stream', (req, res) => {
    const streamIdentity = resolveOptionalStreamUser(req, env);
    realtimeHub.addClient(res, getClientIp(req, { trustProxy }), streamIdentity);
  });

  // Feature routers (with targeted brute-force & abuse rate limiting)
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);
  app.use('/api/cuzdan/yukle', walletLimiter);
  app.use('/api/cuzdan/kupon', walletLimiter);
  app.use('/api/auth', createAuthRouter(db, { authenticate: auth.authenticate, env }));
  app.use(
    '/api/araclar',
    createVehiclesRouter(db, {
      authenticate: auth.authenticate,
      realtimeHub,
      opsEventLog: resolvedOpsLog,
    })
  );
  app.use(
    '/api/kiralamalar',
    createRentalsRouter(db, {
      authenticate: auth.authenticate,
      realtimeHub,
      opsEventLog: resolvedOpsLog,
    })
  );
  app.use('/api/bakim', createMaintenanceRouter(db));
  app.use('/api/bolgeler', createZonesRouter(db));
  app.use('/api/cuzdan', createWalletRouter(db, { authenticate: auth.authenticate }));
  app.use(
    '/api/telemetry',
    createTelemetryRouter(db, {
      realtimeHub,
      authenticate: auth.authenticate,
      requireRole: auth.requireRole,
    })
  );
  app.use(
    '/api/admin/servis',
    createServiceRouter(db, {
      authenticate: auth.authenticate,
      requireRole: auth.requireRole,
      realtimeHub,
      opsEventLog: resolvedOpsLog,
    })
  );
  app.use(
    '/api/admin/bolgeler',
    createAdminZonesRouter(db, {
      authenticate: auth.authenticate,
      requireRole: auth.requireRole,
      realtimeHub,
      opsEventLog: resolvedOpsLog,
    })
  );
  app.use(
    '/api/admin/analitik',
    createAnalyticsRouter(db, {
      authenticate: auth.authenticate,
      requireRole: auth.requireRole,
    })
  );
  app.use(
    '/api/admin',
    createAdminRouter(db, {
      authenticate: auth.authenticate,
      requireRole: auth.requireRole,
      realtimeHub,
      opsEventLog: resolvedOpsLog,
      demoSimulator: resolvedDemoSim,
    })
  );

  // API 404 & centralized error handler
  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = {
  createApp,
  buildCorsOptions,
};
