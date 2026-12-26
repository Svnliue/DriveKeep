import {
  AMASYA_LAT,
  AMASYA_LON,
  PIN_SVGS,
  state,
  escapeHtml,
  cleanModelName,
  clearBoxError,
  showBoxError,
} from './state.js';
import { apiFetch } from './api.js';

const bounds = L.latLngBounds(L.latLng(40.5, 35.7), L.latLng(40.8, 36.0));
export const map = L.map('mapid', {
  maxBounds: bounds,
  minZoom: 11,
  maxZoom: 19,
  zoomControl: true,
}).setView([AMASYA_LAT, AMASYA_LON], 14);

const esriStreetLayer = L.tileLayer(
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
  {
    maxZoom: 19,
    attribution: 'Tiles &copy; Esri &mdash; OpenStreetMap contributors',
  }
);

const osmLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; OpenStreetMap katkıda bulunanları',
});

const esriSatelliteLayer = L.tileLayer(
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  {
    maxZoom: 19,
    attribution: 'Tiles &copy; Esri',
  }
);

esriStreetLayer.addTo(map);

L.control
  .layers(
    {
      'Sokak Haritası': esriStreetLayer,
      OpenStreetMap: osmLayer,
      'Uydu Görünümü': esriSatelliteLayer,
    },
    null,
    { position: 'topright' }
  )
  .addTo(map);

export const zoneLayer = L.layerGroup().addTo(map);
export const heatmapLayer = L.layerGroup();
export const routeLayer = L.layerGroup().addTo(map);
export const markerLayer = L.layerGroup().addTo(map);
export const locationMarkerGroup = L.layerGroup().addTo(map);
export const zoneDrawLayer = L.layerGroup().addTo(map);

let isDrawingZone = false;
let zoneDrawPoints = [];

function getZoneStyle(zoneType) {
  if (zoneType === 'hizmet_alani') {
    return {
      color: '#059669',
      weight: 2,
      opacity: 0.72,
      dashArray: '8, 6',
      lineJoin: 'round',
      lineCap: 'round',
      fillColor: '#10b981',
      fillOpacity: 0.04,
    };
  }
  if (zoneType === 'yasak_park') {
    return {
      color: '#e11d48',
      weight: 1.75,
      opacity: 0.85,
      dashArray: '4, 4',
      lineJoin: 'round',
      lineCap: 'round',
      fillColor: '#f43f5e',
      fillOpacity: 0.18,
    };
  }
  if (zoneType === 'dusuk_hiz') {
    return {
      color: '#d97706',
      weight: 1.75,
      opacity: 0.85,
      lineJoin: 'round',
      lineCap: 'round',
      fillColor: '#f59e0b',
      fillOpacity: 0.16,
    };
  }
  return { color: '#0284c7', weight: 1.5, fillOpacity: 0.08 };
}

export async function loadGeofenceZones() {
  zoneLayer.clearLayers();
  try {
    const res = await apiFetch('/bolgeler');
    if (!res.ok) return;
    const zones = await res.json();

    zones.forEach((zone) => {
      if (!zone.geojson) return;
      const baseStyle = getZoneStyle(zone.bolge_tipi);
      const isInteractive = zone.bolge_tipi !== 'hizmet_alani';
      const layer = L.geoJSON(zone.geojson, {
        interactive: isInteractive,
        style: () => baseStyle,
      });

      if (isInteractive) {
        const speedText = zone.max_hiz_kmh ? ` · Maks. ${escapeHtml(zone.max_hiz_kmh)} km/s` : '';
        const typeLabel =
          zone.bolge_tipi === 'yasak_park' ? 'Yasak Park Bölgesi' : 'Düşük Hız Bölgesi';
        layer.bindTooltip(
          `<strong>${escapeHtml(zone.bolge_adi)}</strong><br><span style="opacity:0.75">${typeLabel}${speedText}</span>`,
          { sticky: true, direction: 'top', className: 'dk-map-tooltip' }
        );
      }

      layer.addTo(zoneLayer);
    });
  } catch (err) {
    console.error('Geofence bölgeleri yüklenemedi:', err);
  }
}

export async function loadHeatmap() {
  heatmapLayer.clearLayers();
  try {
    const res = await apiFetch('/araclar/isi-haritasi');
    if (!res.ok) return;
    const points = await res.json();
    if (!Array.isArray(points) || points.length === 0) return;

    const maxWeight = Math.max(1, ...points.map((p) => Number(p.weight) || 1));
    points.forEach((pt) => {
      const intensity = Math.min(1, (Number(pt.weight) || 1) / maxWeight);
      const color = intensity > 0.65 ? '#e11d48' : intensity > 0.35 ? '#f59e0b' : '#10b981';

      L.circle([pt.lat, pt.lon], {
        radius: 55 + intensity * 65,
        stroke: false,
        fillColor: color,
        fillOpacity: 0.14 + intensity * 0.18,
        interactive: false,
      }).addTo(heatmapLayer);

      L.circle([pt.lat, pt.lon], {
        radius: 22 + intensity * 24,
        stroke: false,
        fillColor: color,
        fillOpacity: 0.24 + intensity * 0.22,
        interactive: false,
      }).addTo(heatmapLayer);
    });
  } catch (err) {
    console.error('Isı haritası yüklenemedi:', err);
  }
}

function isLowBatteryScooter(vehicle) {
  return (
    vehicle.tur_adi === 'Scooter' &&
    vehicle.batarya_seviyesi !== null &&
    vehicle.batarya_seviyesi !== undefined &&
    Number(vehicle.batarya_seviyesi) <= 20
  );
}

function matchesVehicleFilter(vehicle) {
  if (state.activeVehicleFilter === 'all') return true;
  if (state.activeVehicleFilter === 'available') {
    return vehicle.durum === 'bos' && !isLowBatteryScooter(vehicle);
  }
  if (state.activeVehicleFilter === 'scooter') return vehicle.tur_adi === 'Scooter';
  if (state.activeVehicleFilter === 'bike') return vehicle.tur_adi === 'Bisiklet';
  if (state.activeVehicleFilter === 'low') return isLowBatteryScooter(vehicle);
  return true;
}

function calculateDistanceMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function createVehicleIcon(vehicle) {
  const isRented = vehicle.durum === 'kiralandi';
  const isReserved = vehicle.durum === 'rezerve';
  const isInMaintenance = vehicle.durum === 'bakim';
  const isLow = isLowBatteryScooter(vehicle);

  let modifier = vehicle.tur_adi === 'Scooter' ? 'dk-pin--scooter' : 'dk-pin--bike';
  let svg = vehicle.tur_adi === 'Scooter' ? PIN_SVGS.scooter : PIN_SVGS.bike;

  if (isInMaintenance) {
    modifier = 'dk-pin--maintenance';
    svg = PIN_SVGS.maintenance;
  } else if (isRented) {
    modifier = 'dk-pin--rented';
  } else if (isReserved) {
    modifier = 'dk-pin--reserved';
  } else if (isLow) {
    modifier = 'dk-pin--low';
  }

  const batteryBadge =
    vehicle.tur_adi === 'Scooter' &&
    vehicle.batarya_seviyesi !== null &&
    vehicle.batarya_seviyesi !== undefined
      ? `<span class="dk-pin-battery">${Math.round(Number(vehicle.batarya_seviyesi))}%</span>`
      : '';

  return L.divIcon({
    className: 'dk-pin-wrapper',
    html: `<div class="dk-pin ${modifier}"><div class="dk-pin-inner">${svg}</div>${batteryBadge}</div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 34],
    popupAnchor: [0, -32],
  });
}

export function buildPopupHtml(vehicle) {
  const isRented = vehicle.durum === 'kiralandi';
  const isReserved = vehicle.durum === 'rezerve';
  const isInMaintenance = vehicle.durum === 'bakim';
  const isLow = isLowBatteryScooter(vehicle);
  const isOwnReservation =
    isReserved &&
    state.currentUser &&
    (Number(vehicle.rezerve_kullanici_id) === Number(state.currentUser.kullaniciId) ||
      state.currentUser.rol === 'admin');

  const safeModel = escapeHtml(cleanModelName(vehicle.model));
  const safeId = escapeHtml(vehicle.arac_id);
  const safeType = escapeHtml(vehicle.tur_adi);

  let batteryBlock = '';
  if (
    vehicle.tur_adi === 'Scooter' &&
    vehicle.batarya_seviyesi !== null &&
    vehicle.batarya_seviyesi !== undefined
  ) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(vehicle.batarya_seviyesi))));
    const barColor = pct <= 20 ? '#e11d48' : pct <= 50 ? '#d97706' : '#059669';
    batteryBlock = `
      <div class="dk-battery-meter">
        <div class="dk-battery-row">
          <span>Batarya</span>
          <span class="mono" style="color: ${barColor};">${pct}%</span>
        </div>
        <div class="dk-battery-track">
          <div class="dk-battery-fill" style="width: ${pct}%; background: ${barColor};"></div>
        </div>
      </div>
    `;
  }

  let fareBlock = '';
  if (state.selectedDropoffCoords && !isInMaintenance && !isRented) {
    const distM = calculateDistanceMeters(
      Number(vehicle.enlem),
      Number(vehicle.boylam),
      state.selectedDropoffCoords.lat,
      state.selectedDropoffCoords.lon
    );
    const speedKmh = vehicle.tur_adi === 'Bisiklet' ? 12 : 15;
    const estMin = Math.max(1, Math.ceil(distM / ((speedKmh * 1000) / 60)));
    const openFee = Number(vehicle.acilis_ucreti ?? (vehicle.tur_adi === 'Bisiklet' ? 10 : 15));
    const minFee = Number(vehicle.dakika_ucreti ?? (vehicle.tur_adi === 'Bisiklet' ? 2 : 3.5));
    const estTotal = (openFee + estMin * minFee).toFixed(2);
    const distLabel = distM >= 1000 ? `${(distM / 1000).toFixed(2)} km` : `${distM} m`;
    fareBlock = `
      <div class="dk-fare-box">
        Seçili hedefe: <span class="mono">${distLabel}</span> · ~${estMin} dk · <strong>${estTotal} TL</strong>
      </div>
    `;
  }

  let footerBlock;
  if (isReserved) {
    const untilMs = vehicle.rezerve_bitis_zamani ? new Date(vehicle.rezerve_bitis_zamani).getTime() : NaN;
    const remainingMin = Number.isFinite(untilMs)
      ? Math.max(1, Math.ceil((untilMs - Date.now()) / 60000))
      : 10;
    const countdownAttr = Number.isFinite(untilMs) ? ` data-reserve-until="${untilMs}"` : '';
    if (isOwnReservation) {
      footerBlock = `
        <div class="dk-popup-status dk-popup-status--warn mb-2">Sizin için ayrıldı · <span class="mono"${countdownAttr}>${remainingMin} dk</span></div>
        <div class="d-flex flex-column" style="gap: 6px;">
          <button type="button" class="dk-btn dk-btn--primary btn-block rent-vehicle-btn" data-arac-id="${safeId}">Kiralamayı Başlat</button>
          <button type="button" class="dk-btn dk-btn--ghost btn-block cancel-reserve-btn" data-arac-id="${safeId}">Rezervi İptal Et</button>
        </div>
      `;
    } else {
      footerBlock = `<div class="dk-popup-status dk-popup-status--warn">Rezerve edildi (<span class="mono"${countdownAttr}>${remainingMin} dk</span>)</div>`;
    }
  } else if (!isRented && !isInMaintenance && !isLow) {
    footerBlock = `
      <div class="d-flex flex-column" style="gap: 6px;">
        <button type="button" class="dk-btn dk-btn--primary btn-block rent-vehicle-btn" data-arac-id="${safeId}">Kiralamayı Başlat</button>
        <button type="button" class="dk-btn dk-btn--ghost btn-block reserve-vehicle-btn" data-arac-id="${safeId}">10 dk Rezerve Et</button>
      </div>
    `;
  } else if (isInMaintenance) {
    footerBlock = '<div class="dk-popup-status dk-popup-status--muted">Bakımda — Kiralanamaz</div>';
  } else if (isRented) {
    footerBlock = '<div class="dk-popup-status dk-popup-status--muted">Şu anda aktif sürüşte</div>';
  } else {
    footerBlock =
      '<div class="dk-popup-status dk-popup-status--warn">Batarya düşük (&le;20%) — Şarj gerekli</div>';
  }

  return `
    <div class="dk-popup">
      <div class="dk-popup-head">
        <span class="dk-popup-title">${safeModel}</span>
        <span class="dk-popup-id">#${safeId}</span>
      </div>
      <div class="dk-popup-meta">${safeType}</div>
      ${batteryBlock}
      ${fareBlock}
      ${footerBlock}
    </div>
  `;
}

export function upsertVehicleMarker(vehicle) {
  const id = Number(vehicle.arac_id);
  state.vehiclesById.set(id, vehicle);

  const visible = matchesVehicleFilter(vehicle);
  let marker = state.vehicleMarkersById.get(id);

  if (!visible) {
    if (marker) {
      markerLayer.removeLayer(marker);
      state.vehicleMarkersById.delete(id);
    }
    return;
  }

  const icon = createVehicleIcon(vehicle);
  if (marker) {
    marker.setLatLng([vehicle.enlem, vehicle.boylam]);
    marker.setIcon(icon);
    marker.unbindTooltip();
    marker.unbindPopup();
  } else {
    marker = L.marker([vehicle.enlem, vehicle.boylam], { icon });
    marker.addTo(markerLayer);
    state.vehicleMarkersById.set(id, marker);
  }

  marker.bindPopup(buildPopupHtml(vehicle), { maxWidth: 260 });
  if (vehicle.durum === 'kiralandi') {
    const batLabel =
      vehicle.tur_adi === 'Scooter' &&
      vehicle.batarya_seviyesi !== null &&
      vehicle.batarya_seviyesi !== undefined
        ? ` · ${Math.round(Number(vehicle.batarya_seviyesi))}%`
        : '';
    marker.bindTooltip(`${escapeHtml(cleanModelName(vehicle.model))} (Sürüşte${batLabel})`, {
      direction: 'top',
      offset: [0, -28],
    });
  }
}

export function applyVehicleFilter(filter) {
  state.activeVehicleFilter = filter;
  document.querySelectorAll('.dk-filter-chip').forEach((chip) => {
    chip.classList.toggle('is-active', chip.getAttribute('data-filter') === filter);
  });

  markerLayer.clearLayers();
  state.vehicleMarkersById.clear();
  for (const vehicle of state.vehiclesById.values()) {
    upsertVehicleMarker(vehicle);
  }
}

export function focusVehicleOnMap(aracId) {
  const id = Number(aracId);
  const vehicle = state.vehiclesById.get(id);
  if (!vehicle) return;

  if (!matchesVehicleFilter(vehicle)) {
    applyVehicleFilter('all');
  }

  map.flyTo([vehicle.enlem, vehicle.boylam], 16, { duration: 0.6 });
  setTimeout(() => {
    const marker = state.vehicleMarkersById.get(id);
    if (marker) marker.openPopup();
  }, 450);
}

export function clearVehicleRoute() {
  routeLayer.clearLayers();
  const clearBtn = document.getElementById('clear-route-btn');
  if (clearBtn) clearBtn.classList.add('d-none');
}

export async function showVehicleRoute(aracId, label = '') {
  const id = Number(aracId);
  if (!id) return;

  try {
    const res = await apiFetch(`/araclar/${id}/rota?limit=60`);
    if (!res.ok) return;
    const data = await res.json();
    const points = Array.isArray(data.points) ? data.points : [];

    routeLayer.clearLayers();
    const clearBtn = document.getElementById('clear-route-btn');

    if (points.length === 0) {
      if (clearBtn) clearBtn.classList.add('d-none');
      focusVehicleOnMap(id);
      return;
    }

    const latlngs = points.map((p) => [p.lat, p.lon]);
    const title = label ? `${label} (#${id})` : `Araç #${id}`;

    if (latlngs.length >= 2) {
      const polyline = L.polyline(latlngs, {
        color: '#059669',
        weight: 4,
        opacity: 0.9,
        dashArray: '8, 6',
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(routeLayer);

      polyline.bindTooltip(`${escapeHtml(title)} · ${latlngs.length} GPS noktası`, {
        sticky: true,
        direction: 'top',
      });

      L.circleMarker(latlngs[0], {
        radius: 6,
        color: '#059669',
        weight: 2.5,
        fillColor: '#ffffff',
        fillOpacity: 1,
      })
        .bindTooltip(`Başlangıç · ${escapeHtml(title)}`, { direction: 'top' })
        .addTo(routeLayer);

      L.circleMarker(latlngs[latlngs.length - 1], {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#059669',
        fillOpacity: 1,
      })
        .bindTooltip(`Son Konum · ${escapeHtml(title)}`, { direction: 'top' })
        .addTo(routeLayer);

      map.fitBounds(polyline.getBounds(), { padding: [50, 50], maxZoom: 16 });
    } else {
      L.circleMarker(latlngs[0], {
        radius: 7,
        color: '#ffffff',
        weight: 2,
        fillColor: '#059669',
        fillOpacity: 1,
      })
        .bindTooltip(`Son Konum · ${escapeHtml(title)}`, { direction: 'top' })
        .addTo(routeLayer);

      map.flyTo(latlngs[0], 16, { duration: 0.6 });
    }

    if (clearBtn) clearBtn.classList.remove('d-none');

    const mapEl = document.getElementById('mapid');
    if (mapEl) mapEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    console.error('Sürüş rotası yüklenirken hata:', error);
  }
}

export async function loadVehicleMarkers() {
  try {
    const response = await apiFetch('/araclar/konum');
    if (!response.ok) throw new Error(`API Hatası: ${response.status}`);

    const vehicles = await response.json();
    state.vehiclesById.clear();
    markerLayer.clearLayers();
    state.vehicleMarkersById.clear();
    vehicles.forEach(upsertVehicleMarker);
  } catch (error) {
    console.error('Marker yüklenirken hata:', error);
  }
}

function renderZoneDrawPreview() {
  zoneDrawLayer.clearLayers();
  const hint = document.getElementById('zone-draw-hint');
  const finishBtn = document.getElementById('zone-draw-finish-btn');

  if (hint) {
    hint.textContent =
      zoneDrawPoints.length < 3
        ? `Haritaya en az 3 köşe noktası tıklayın (${zoneDrawPoints.length} nokta)`
        : `${zoneDrawPoints.length} köşe seçildi — Kaydet'e basarak bölgeyi ekleyin`;
  }
  if (finishBtn) finishBtn.disabled = zoneDrawPoints.length < 3;

  zoneDrawPoints.forEach((pt, idx) => {
    L.circleMarker(pt, {
      radius: 5,
      color: '#ffffff',
      weight: 2,
      fillColor: idx === 0 ? '#059669' : '#0284c7',
      fillOpacity: 1,
    }).addTo(zoneDrawLayer);
  });

  if (zoneDrawPoints.length >= 2) {
    if (zoneDrawPoints.length >= 3) {
      L.polygon(zoneDrawPoints, {
        color: '#0284c7',
        weight: 2,
        dashArray: '5, 5',
        fillColor: '#38bdf8',
        fillOpacity: 0.2,
      }).addTo(zoneDrawLayer);
    } else {
      L.polyline(zoneDrawPoints, {
        color: '#0284c7',
        weight: 2,
        dashArray: '5, 5',
      }).addTo(zoneDrawLayer);
    }
  }
}

export function startZoneDrawing() {
  if (!state.currentUser || state.currentUser.rol !== 'admin') return;
  isDrawingZone = true;
  zoneDrawPoints = [];
  locationMarkerGroup.clearLayers();
  renderZoneDrawPreview();
  const bar = document.getElementById('zone-draw-bar');
  if (bar) bar.classList.remove('d-none');
  const mapEl = document.getElementById('mapid');
  if (mapEl) {
    mapEl.style.cursor = 'crosshair';
    mapEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

export function cancelZoneDrawing() {
  isDrawingZone = false;
  zoneDrawPoints = [];
  zoneDrawLayer.clearLayers();
  const bar = document.getElementById('zone-draw-bar');
  if (bar) bar.classList.add('d-none');
  const mapEl = document.getElementById('mapid');
  if (mapEl) mapEl.style.cursor = '';
}

export function undoZoneDrawPoint() {
  if (zoneDrawPoints.length > 0) {
    zoneDrawPoints.pop();
    renderZoneDrawPreview();
  }
}

export function openZoneEditorModal() {
  if (zoneDrawPoints.length < 3) return;
  clearBoxError('zone-editor-error');
  document.getElementById('zone-editor-name').value = '';
  document.getElementById('zone-editor-type').value = 'yasak_park';
  document.getElementById('zone-editor-speed').value = '';
  document.getElementById('zone-editor-points-summary').textContent =
    `${zoneDrawPoints.length} köşeli poligon PostGIS (SRID 4326) olarak kaydedilecek.`;
  $('#zoneEditorModal').modal('show');
}

export async function submitZoneEditor(onSaved) {
  clearBoxError('zone-editor-error');
  const bolgeAdi = document.getElementById('zone-editor-name').value.trim();
  const bolgeTipi = document.getElementById('zone-editor-type').value;
  const maxHizRaw = document.getElementById('zone-editor-speed').value;

  const payload = {
    bolgeAdi,
    bolgeTipi,
    points: zoneDrawPoints,
  };
  if (maxHizRaw !== '') payload.maxHizKmh = Number(maxHizRaw);

  const btn = document.getElementById('submit-zone-editor-btn');
  btn.disabled = true;

  try {
    const res = await apiFetch('/admin/bolgeler', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      showBoxError('zone-editor-error', data.message || 'Bölge kaydedilemedi.');
      return;
    }

    $('#zoneEditorModal').modal('hide');
    cancelZoneDrawing();
    await loadGeofenceZones();
    if (onSaved) await onSaved();
  } catch {
    showBoxError('zone-editor-error', 'Sunucuya bağlanılamadı.');
  } finally {
    btn.disabled = false;
  }
}

export function initMapClickHandler() {
  map.on('click', async (e) => {
    if (isDrawingZone) {
      zoneDrawPoints.push([Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))]);
      renderZoneDrawPreview();
      return;
    }

    locationMarkerGroup.clearLayers();

    const { lat, lng: lon } = e.latlng;
    state.selectedDropoffCoords = { lat, lon };
    for (const [id, marker] of state.vehicleMarkersById.entries()) {
      const v = state.vehiclesById.get(id);
      if (v) marker.setPopupContent(buildPopupHtml(v));
    }

    L.marker([lat, lon], {
      icon: L.divIcon({
        className: 'dk-pin-wrapper',
        html: '<div class="dk-target-pin"></div>',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      }),
    }).addTo(locationMarkerGroup);

    const closestBox = document.getElementById('closest-vehicles');
    closestBox.className = 'dk-empty';
    closestBox.textContent = 'Konum ve en yakın araçlar sorgulanıyor...';

    try {
      const [nearestRes, zoneRes] = await Promise.all([
        apiFetch(`/araclar/yakin?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),
        apiFetch(`/bolgeler/kontrol?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),
      ]);

      if (!nearestRes.ok) throw new Error(`API Hatası: ${nearestRes.status}`);
      const closestVehicles = await nearestRes.json();
      const zoneInfo = zoneRes.ok ? await zoneRes.json() : null;

      closestBox.className = '';
      closestBox.textContent = '';

      if (zoneInfo) {
        const banner = document.createElement('div');
        if (!zoneInfo.canPark) {
          banner.className = 'dk-zone-banner dk-zone-banner--blocked';
          banner.textContent = `Park yasak · ${zoneInfo.reason}`;
        } else if (zoneInfo.maxSpeedKmh) {
          banner.className = 'dk-zone-banner dk-zone-banner--slow';
          banner.textContent = `Parka uygun · Düşük Hız (${zoneInfo.maxSpeedKmh} km/s)`;
        } else {
          banner.className = 'dk-zone-banner dk-zone-banner--ok';
          banner.textContent = 'Hizmet alanı içi · Parka uygun';
        }
        closestBox.appendChild(banner);
      }

      if (!Array.isArray(closestVehicles) || closestVehicles.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'dk-empty';
        empty.textContent = 'Yakında kiralanabilir müsait araç bulunamadı.';
        closestBox.appendChild(empty);
        return;
      }

      const ul = document.createElement('ul');
      ul.className = 'dk-list';

      closestVehicles.forEach((v, index) => {
        const li = document.createElement('li');
        li.className = 'dk-list-item dk-list-item--clickable';
        li.title = 'Haritada araca git';
        li.addEventListener('click', () => focusVehicleOnMap(v.arac_id));

        const left = document.createElement('div');
        left.className = 'dk-list-main';
        left.textContent = `${index + 1}. ${cleanModelName(v.model)} (#${v.arac_id})`;

        const right = document.createElement('span');
        right.className = 'dk-badge dk-badge--success';
        right.textContent = `${Math.round(Number(v.mesafe_metre))} m`;

        li.appendChild(left);
        li.appendChild(right);
        ul.appendChild(li);
      });

      closestBox.appendChild(ul);
    } catch (error) {
      console.error('Yakın araç sorgu hatası:', error);
      closestBox.className = 'dk-empty';
      closestBox.textContent = 'En yakın araçlar yüklenirken hata oluştu.';
    }
  });
}
