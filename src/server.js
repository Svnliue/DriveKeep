require('dotenv').config();

const db = require('./config/db');
const { createApp } = require('./app');
const { createRealtimeHub } = require('./services/realtimeHub');
const { createTelemetrySimulator } = require('./services/telemetrySimulator');

const port = Number(process.env.PORT) || 3000;
const realtimeHub = createRealtimeHub();
const app = createApp({ db, realtimeHub });

const simulatorEnabled = process.env.ENABLE_SIMULATOR !== 'false';
const simulatorIntervalMs = Number(process.env.SIMULATOR_INTERVAL_MS) || 5000;
const simulator = createTelemetrySimulator({
  db,
  realtimeHub,
  opsEventLog: app.locals.opsEventLog,
  intervalMs: simulatorIntervalMs,
});

const server = app.listen(port, () => {
  console.log(`DriveKeep API sunucusu http://localhost:${port} adresinde çalışıyor.`);
  if (app.locals.opsEventLog && typeof app.locals.opsEventLog.hydrate === 'function') {
    app.locals.opsEventLog.hydrate().catch(() => {});
  }
  if (simulatorEnabled) {
    simulator.start();
    console.log(`Canlı GPS & batarya simülatörü aktif (${simulatorIntervalMs} ms).`);
  }
});

async function shutdown(signal) {
  console.log(`\n${signal} sinyali alındı, sunucu kapatılıyor...`);
  simulator.stop();
  if (app.locals.demoSimulator) {
    app.locals.demoSimulator.stop();
  }
  realtimeHub.closeAll();
  server.close(async () => {
    try {
      if (app.locals.opsEventLog && typeof app.locals.opsEventLog.flush === 'function') {
        await app.locals.opsEventLog.flush();
      }
      await db.close();
    } catch (err) {
      console.error('Veritabanı havuzu kapatılırken hata:', err.message);
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
