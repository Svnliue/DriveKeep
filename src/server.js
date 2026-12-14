require('dotenv').config();

const db = require('./config/db');
const { createApp } = require('./app');

const port = Number(process.env.PORT) || 3000;
const app = createApp({ db });

const server = app.listen(port, () => {
  console.log(`DriveKeep API sunucusu http://localhost:${port} adresinde çalışıyor.`);
});

async function shutdown(signal) {
  console.log(`\n${signal} sinyali alındı, sunucu kapatılıyor...`);
  server.close(async () => {
    try {
      await db.close();
    } catch (err) {
      console.error('Veritabanı havuzu kapatılırken hata:', err.message);
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
