function evaluateZones(matchedZones) {
  const serviceAreas = matchedZones.filter((z) => z.bolge_tipi === 'hizmet_alani');
  const noParkZones = matchedZones.filter((z) => z.bolge_tipi === 'yasak_park');
  const lowSpeedZones = matchedZones.filter((z) => z.bolge_tipi === 'dusuk_hiz');

  const inServiceArea = serviceAreas.length > 0;
  const inNoParkZone = noParkZones.length > 0;
  const inLowSpeedZone = lowSpeedZones.length > 0;

  const speedLimits = matchedZones
    .map((z) => z.max_hiz_kmh)
    .filter((v) => v !== null && v !== undefined)
    .map(Number)
    .filter(Number.isFinite);
  const maxSpeedKmh = speedLimits.length > 0 ? Math.min(...speedLimits) : null;

  let canPark = true;
  let reason = null;

  if (!inServiceArea) {
    canPark = false;
    reason = 'Hizmet alanı dışına park edilemez. Lütfen yeşil hizmet bölgesi içinde sürüşü bitirin.';
  } else if (inNoParkZone) {
    canPark = false;
    reason = `Yasak park bölgesi (${noParkZones[0].bolge_adi}) içine park edilemez.`;
  }

  return {
    inServiceArea,
    inNoParkZone,
    inLowSpeedZone,
    maxSpeedKmh,
    canPark,
    reason,
    matchedZones,
  };
}

async function checkPointGeofence(db, lat, lon) {
  const sqlQuery = `
    SELECT
      bolge_id,
      bolge_adi,
      bolge_tipi,
      max_hiz_kmh
    FROM public.bolge
    WHERE aktif = TRUE
      AND public.ST_Contains(
        geometri,
        public.ST_SetSRID(public.ST_MakePoint($1, $2), 4326)
      )
    ORDER BY bolge_id ASC;
  `;

  const { rows } = await db.query(sqlQuery, [lon, lat]);
  return evaluateZones(rows);
}

module.exports = {
  evaluateZones,
  checkPointGeofence,
};
