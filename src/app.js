const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const defaultDb = require('./config/db');
const { createAuthMiddleware } = require('./middleware/auth');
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

function createApp({
  db = defaultDb,
  env = process.env,
  realtimeHub = createRealtimeHub(),
  opsEventLog = null,
  demoSimulator = null,
} = {}) {
  const app = express();
  const auth = createAuthMiddleware(env);
  const resolvedOpsLog = opsEventLog || createOpsEventLog({ realtimeHub });
  const resolvedDemoSim =
    demoSimulator ||
    createDemoTrafficSimulator({
      db,
      realtimeHub,
      opsEventLog: resolvedOpsLog,
      intervalMs: Number(env.DEMO_TRAFFIC_INTERVAL_MS) || 7000,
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

  // Real-time Server-Sent Events stream for live fleet updates
  app.get('/api/stream', (req, res) => {
    realtimeHub.addClient(res);
  });

  // Feature routers
  app.use('/api/auth', createAuthRouter(db, { authenticate: auth.authenticate, env }));
  app.use('/api/araclar', createVehiclesRouter(db));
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
