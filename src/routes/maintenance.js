const express = require('express');

function createMaintenanceRouter(db) {
  const router = express.Router();

  // GET /api/bakim/dusuk-batarya - Available scooters with battery <= 20%
  router.get('/dusuk-batarya', async (req, res) => {
    const sqlQuery = `
      SELECT
        A.arac_id,
        A.model,
        A.batarya_seviyesi
      FROM public.arac A
      INNER JOIN public.aracturu AT ON A.tur_id = AT.tur_id
      WHERE AT.tur_adi = 'Scooter'
        AND A.durum = 'bos'
        AND A.batarya_seviyesi <= 20.00
      ORDER BY A.batarya_seviyesi ASC, A.arac_id ASC;
    `;

    const { rows } = await db.query(sqlQuery);
    res.json(rows);
  });

  return router;
}

module.exports = createMaintenanceRouter;
