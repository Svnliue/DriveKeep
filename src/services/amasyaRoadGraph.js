// Real Amasya urban street corridor nodes & road graph (SRID 4326)
// Keeps live vehicle movement aligned to city boulevards & bridges instead of random off-road jumps.

const AMASYA_ROAD_NODES = {
  istasyon_bati: { lat: 40.6462, lon: 35.8195, name: 'İstasyon Cad. Batı' },
  istasyon_merkez: { lat: 40.6486, lon: 35.8255, name: 'İstasyon Caddesi' },
  seyhcui_giris: { lat: 40.6548, lon: 35.8212, name: 'Şeyhcui Bulvarı' },
  yavuz_selim_bati: { lat: 40.6512, lon: 35.8304, name: 'Yavuz Selim Meydanı Batı' },
  ataturk_merkez: { lat: 40.6524, lon: 35.8342, name: 'Atatürk Bulvarı Merkez' },
  hukumet_koprusu: { lat: 40.6534, lon: 35.8368, name: 'Hükümet Köprüsü' },
  sehzadeler_bati: { lat: 40.6522, lon: 35.8384, name: 'Şehzadeler Gezi Yolu Batı' },
  sehzadeler_dogu: { lat: 40.6531, lon: 35.8422, name: 'Şehzadeler Gezi Yolu Doğu' },
  mehmet_pasa: { lat: 40.6506, lon: 35.8452, name: 'Mehmet Paşa Caddesi' },
  kocacik_meydani: { lat: 40.6468, lon: 35.8348, name: 'Kocacık Meydanı' },
  ziya_pasa_guney: { lat: 40.6488, lon: 35.8398, name: 'Ziya Paşa Bulvarı' },
  beyazit_kulliye: { lat: 40.6508, lon: 35.8276, name: 'II. Bayezid Külliyesi Önü' },
  yesilirmak_dogu: { lat: 40.6556, lon: 35.8476, name: 'Yeşilırmak Cad. Doğu' },
};

const AMASYA_ROAD_EDGES = {
  istasyon_bati: ['istasyon_merkez', 'seyhcui_giris'],
  istasyon_merkez: ['istasyon_bati', 'beyazit_kulliye', 'kocacik_meydani'],
  seyhcui_giris: ['istasyon_bati', 'beyazit_kulliye'],
  beyazit_kulliye: ['istasyon_merkez', 'seyhcui_giris', 'yavuz_selim_bati'],
  yavuz_selim_bati: ['beyazit_kulliye', 'ataturk_merkez', 'kocacik_meydani'],
  ataturk_merkez: ['yavuz_selim_bati', 'hukumet_koprusu', 'sehzadeler_bati'],
  hukumet_koprusu: ['ataturk_merkez', 'sehzadeler_bati', 'sehzadeler_dogu'],
  sehzadeler_bati: ['ataturk_merkez', 'hukumet_koprusu', 'sehzadeler_dogu', 'ziya_pasa_guney'],
  sehzadeler_dogu: ['hukumet_koprusu', 'sehzadeler_bati', 'mehmet_pasa', 'yesilirmak_dogu'],
  mehmet_pasa: ['sehzadeler_dogu', 'ziya_pasa_guney', 'yesilirmak_dogu'],
  ziya_pasa_guney: ['sehzadeler_bati', 'mehmet_pasa', 'kocacik_meydani'],
  kocacik_meydani: ['istasyon_merkez', 'yavuz_selim_bati', 'ziya_pasa_guney'],
  yesilirmak_dogu: ['sehzadeler_dogu', 'mehmet_pasa'],
};

function sqDist(lat1, lon1, lat2, lon2) {
  const dLat = lat2 - lat1;
  const dLon = lon2 - lon1;
  return dLat * dLat + dLon * dLon;
}

function findNearestNodeId(lat, lon) {
  let bestId = 'ataturk_merkez';
  let bestDist = Infinity;
  for (const [id, node] of Object.entries(AMASYA_ROAD_NODES)) {
    const d = sqDist(lat, lon, node.lat, node.lon);
    if (d < bestDist) {
      bestDist = d;
      bestId = id;
    }
  }
  return bestId;
}

function pickNextTargetNode(currentNodeId, previousNodeId = null, randomFn = Math.random) {
  const neighbors = AMASYA_ROAD_EDGES[currentNodeId] || [];
  if (neighbors.length === 0) return currentNodeId;

  const forward = previousNodeId
    ? neighbors.filter((n) => n !== previousNodeId)
    : neighbors;
  const pool = forward.length > 0 ? forward : neighbors;
  const idx = Math.min(pool.length - 1, Math.floor(randomFn() * pool.length));
  return pool[idx];
}

function advanceAlongRoad({
  lat,
  lon,
  stepDegrees,
  routeState = null,
  randomFn = Math.random,
}) {
  let targetId = routeState?.targetNodeId || null;
  let prevId = routeState?.previousNodeId || null;

  if (!targetId || !AMASYA_ROAD_NODES[targetId]) {
    const nearestId = findNearestNodeId(lat, lon);
    const nearest = AMASYA_ROAD_NODES[nearestId];
    // If vehicle is far from the nearest intersection, head to it first; otherwise head to a neighbor
    if (Math.sqrt(sqDist(lat, lon, nearest.lat, nearest.lon)) > stepDegrees * 0.6) {
      targetId = nearestId;
    } else {
      prevId = nearestId;
      targetId = pickNextTargetNode(nearestId, null, randomFn);
    }
  }

  const target = AMASYA_ROAD_NODES[targetId];
  const dLat = target.lat - lat;
  const dLon = target.lon - lon;
  const dist = Math.sqrt(dLat * dLat + dLon * dLon);

  if (dist <= stepDegrees || dist === 0) {
    const nextTargetId = pickNextTargetNode(targetId, prevId, randomFn);
    return {
      lat: Number(target.lat.toFixed(6)),
      lon: Number(target.lon.toFixed(6)),
      routeState: {
        previousNodeId: targetId,
        targetNodeId: nextTargetId,
      },
    };
  }

  const ratio = stepDegrees / dist;
  return {
    lat: Number((lat + dLat * ratio).toFixed(6)),
    lon: Number((lon + dLon * ratio).toFixed(6)),
    routeState: {
      previousNodeId: prevId,
      targetNodeId: targetId,
    },
  };
}

module.exports = {
  AMASYA_ROAD_NODES,
  AMASYA_ROAD_EDGES,
  findNearestNodeId,
  pickNextTargetNode,
  advanceAlongRoad,
};
