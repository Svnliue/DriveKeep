/* global L, $ */

const API_URL = '/api';
const AMASYA_LAT = 40.6525;
const AMASYA_LON = 35.835;
const TOKEN_STORAGE_KEY = 'drivekeep_token';

let currentUser = null;
let authMode = 'login';
let pendingRentalData = null;
let selectedDropoffCoords = null;
let activeVehicleFilter = 'all';

const vehiclesById = new Map();
const vehicleMarkersById = new Map();

// Crisp inline SVG icons for custom map pins
const PIN_SVGS = {
  scooter:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="18" r="2.2"/><path d="M8.5 18H14l2.8-8.5H19"/><path d="M13 6h3.2"/></svg>',
  bike:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17.5" r="3"/><circle cx="18.5" cy="17.5" r="3"/><path d="M15 6h3l1 4"/><path d="M5.5 17.5L10 9h5l-3.5 8.5"/><path d="M10 9l-2-3H6"/></svg>',
  maintenance:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
};

function getAuthToken() {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

function setAuthToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return fetch(`${API_URL}${path}`, { ...options, headers });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanModelName(name) {
  return name ? String(name).replace(/\s*\(\d+\)$/, '') : 'Bilinmiyor';
}

function showBoxError(elementId, message) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = message;
  el.classList.remove('d-none');
}

function clearBoxError(elementId) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = '';
  el.classList.add('d-none');
}

// ============================================================================
// 1. Dark Mode
// ============================================================================

function syncThemeIcon() {
  const icon = document.getElementById('theme-icon');
  if (!icon) return;
  const isDark = document.body.classList.contains('dark-mode');
  icon.className = isDark ? 'fas fa-sun' : 'fas fa-moon';
}

function initDarkMode() {
  if (localStorage.getItem('darkMode') === 'true') {
    document.body.classList.add('dark-mode');
  }
  syncThemeIcon();

  document.getElementById('dark-mode-toggle').addEventListener('click', () => {
    document.body.classList.toggle('dark-mode');
    localStorage.setItem('darkMode', String(document.body.classList.contains('dark-mode')));
    syncThemeIcon();
  });
}

// ============================================================================
// 2. Auth & RBAC UI
// ============================================================================

function renderAuthState() {
  const guestControls = document.getElementById('auth-guest-controls');
  const userControls = document.getElementById('auth-user-controls');
  const adminPanel = document.getElementById('admin-panel');

  if (currentUser) {
    guestControls.classList.remove('d-flex');
    guestControls.classList.add('d-none');
    userControls.classList.remove('d-none');
    userControls.classList.add('d-flex');

    const roleBadge = document.getElementById('header-user-role');
    const isAdmin = currentUser.rol === 'admin';
    roleBadge.textContent = isAdmin ? 'Admin' : 'Üye';
    roleBadge.className = isAdmin ? 'dk-role-tag is-admin' : 'dk-role-tag';
    document.getElementById('header-user-name').textContent = currentUser.adSoyad;

    if (currentUser.bakiye !== undefined && currentUser.bakiye !== null) {
      document.getElementById('header-wallet-balance').textContent = `${Number(currentUser.bakiye).toFixed(2)} TL`;
    }

    if (adminPanel) {
      adminPanel.classList.toggle('d-none', !isAdmin);
    }
    const drawBtn = document.getElementById('start-zone-draw-btn');
    if (drawBtn) {
      drawBtn.classList.toggle('d-none', !isAdmin);
    }
  } else {
    userControls.classList.remove('d-flex');
    userControls.classList.add('d-none');
    guestControls.classList.remove('d-none');
    guestControls.classList.add('d-flex');
    if (adminPanel) {
      adminPanel.classList.add('d-none');
    }
    const drawBtn = document.getElementById('start-zone-draw-btn');
    if (drawBtn) {
      drawBtn.classList.add('d-none');
    }
  }
}

function setAuthModalMode(mode) {
  authMode = mode;
  clearBoxError('auth-form-error');
  const isLogin = mode === 'login';

  document.getElementById('tab-login-btn').classList.toggle('active', isLogin);
  document.getElementById('tab-register-btn').classList.toggle('active', !isLogin);
  document.getElementById('login-form-section').classList.toggle('d-none', !isLogin);
  document.getElementById('register-form-section').classList.toggle('d-none', isLogin);
  document.getElementById('authModalLabel').textContent = isLogin
    ? 'DriveKeep Hesap Girişi'
    : 'Yeni DriveKeep Hesabı';
  document.getElementById('auth-submit-btn').textContent = isLogin ? 'Giriş Yap' : 'Kayıt Ol';
}

function openAuthModal(mode = 'login') {
  setAuthModalMode(mode);
  $('#authModal').modal('show');
}

async function restoreSession() {
  if (!getAuthToken()) {
    currentUser = null;
    renderAuthState();
    return;
  }

  try {
    const res = await apiFetch('/auth/me');
    if (!res.ok) {
      setAuthToken(null);
      currentUser = null;
    } else {
      const data = await res.json();
      currentUser = data.user;
    }
  } catch {
    currentUser = null;
  }
  renderAuthState();
}

async function submitAuthForm() {
  clearBoxError('auth-form-error');
  const btn = document.getElementById('auth-submit-btn');
  btn.disabled = true;

  try {
    let endpoint = '/auth/login';
    let payload;

    if (authMode === 'login') {
      payload = {
        eposta: document.getElementById('login-email').value.trim(),
        sifre: document.getElementById('login-password').value,
      };
    } else {
      endpoint = '/auth/register';
      payload = {
        adSoyad: document.getElementById('register-name').value.trim(),
        eposta: document.getElementById('register-email').value.trim(),
        telefon: document.getElementById('register-phone').value.replace(/\D/g, ''),
        sifre: document.getElementById('register-password').value,
      };
    }

    const res = await fetch(`${API_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      showBoxError('auth-form-error', data.message || 'İşlem başarısız.');
      return;
    }

    setAuthToken(data.token);
    currentUser = data.user;
    renderAuthState();
    $('#authModal').modal('hide');
    await Promise.all([loadDashboardData(), loadVehicleMarkers(), loadWalletData(), loadAdminPanel()]);
  } catch {
    showBoxError('auth-form-error', 'Sunucuya bağlanılamadı.');
  } finally {
    btn.disabled = false;
  }
}

function logoutUser() {
  setAuthToken(null);
  currentUser = null;
  renderAuthState();
  loadDashboardData();
}

// ============================================================================
// 3. Harita Başlatma (Amasya) & Geofencing Bölgeleri
// ============================================================================

const bounds = L.latLngBounds(L.latLng(40.5, 35.7), L.latLng(40.8, 36.0));
const map = L.map('mapid', {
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

const zoneLayer = L.layerGroup().addTo(map);
const heatmapLayer = L.layerGroup();
const routeLayer = L.layerGroup().addTo(map);
const markerLayer = L.layerGroup().addTo(map);
const locationMarkerGroup = L.layerGroup().addTo(map);

async function loadHeatmap() {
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
      fillColor: '#f59e0b',
      fillOpacity: 0.16,
    };
  }
  return { color: '#0284c7', weight: 1.5, fillOpacity: 0.08 };
}

async function loadGeofenceZones() {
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
        layer.bindTooltip(`<strong>${escapeHtml(zone.bolge_adi)}</strong>${speedText}`, { sticky: true });
        layer.on('mouseover', () => layer.setStyle({ fillOpacity: baseStyle.fillOpacity + 0.12, weight: 2.5 }));
        layer.on('mouseout', () => layer.setStyle(baseStyle));
      }

      layer.addTo(zoneLayer);
    });
  } catch (err) {
    console.error('Geofence bölgeleri yüklenemedi:', err);
  }
}

// ============================================================================
// 4. Özel SVG Araç Pinleri, Filtreleme & Popup Kartları
// ============================================================================

function isLowBatteryScooter(vehicle) {
  return (
    vehicle.tur_adi === 'Scooter' &&
    vehicle.batarya_seviyesi !== null &&
    vehicle.batarya_seviyesi !== undefined &&
    Number(vehicle.batarya_seviyesi) <= 20
  );
}

function matchesVehicleFilter(vehicle) {
  if (activeVehicleFilter === 'all') return true;
  if (activeVehicleFilter === 'available') {
    return vehicle.durum === 'bos' && !isLowBatteryScooter(vehicle);
  }
  if (activeVehicleFilter === 'scooter') return vehicle.tur_adi === 'Scooter';
  if (activeVehicleFilter === 'bike') return vehicle.tur_adi === 'Bisiklet';
  if (activeVehicleFilter === 'low') return isLowBatteryScooter(vehicle);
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
    vehicle.tur_adi === 'Scooter' && vehicle.batarya_seviyesi !== null && vehicle.batarya_seviyesi !== undefined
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

function buildPopupHtml(vehicle) {
  const isRented = vehicle.durum === 'kiralandi';
  const isReserved = vehicle.durum === 'rezerve';
  const isInMaintenance = vehicle.durum === 'bakim';
  const isLow = isLowBatteryScooter(vehicle);
  const isOwnReservation =
    isReserved &&
    currentUser &&
    (Number(vehicle.rezerve_kullanici_id) === Number(currentUser.kullaniciId) ||
      currentUser.rol === 'admin');

  const safeModel = escapeHtml(cleanModelName(vehicle.model));
  const safeId = escapeHtml(vehicle.arac_id);
  const safeType = escapeHtml(vehicle.tur_adi);

  let batteryBlock = '';
  if (vehicle.tur_adi === 'Scooter' && vehicle.batarya_seviyesi !== null && vehicle.batarya_seviyesi !== undefined) {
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
  if (selectedDropoffCoords && !isInMaintenance && !isRented) {
    const distM = calculateDistanceMeters(
      Number(vehicle.enlem),
      Number(vehicle.boylam),
      selectedDropoffCoords.lat,
      selectedDropoffCoords.lon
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

  let footerBlock = '';
  if (isReserved) {
    const remainingMin = vehicle.rezerve_bitis_zamani
      ? Math.max(1, Math.ceil((new Date(vehicle.rezerve_bitis_zamani) - Date.now()) / 60000))
      : 10;
    if (isOwnReservation) {
      footerBlock = `
        <div class="dk-popup-status dk-popup-status--warn mb-2">Sizin için ayrıldı · ${remainingMin} dk kaldı</div>
        <div class="d-flex flex-column" style="gap: 6px;">
          <button type="button" class="dk-btn dk-btn--primary btn-block rent-vehicle-btn" data-arac-id="${safeId}">Kiralamayı Başlat</button>
          <button type="button" class="dk-btn dk-btn--ghost btn-block cancel-reserve-btn" data-arac-id="${safeId}">Rezervi İptal Et</button>
        </div>
      `;
    } else {
      footerBlock = `<div class="dk-popup-status dk-popup-status--warn">Rezerve edildi (${remainingMin} dk)</div>`;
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
    footerBlock = '<div class="dk-popup-status dk-popup-status--warn">Batarya düşük (&le;20%) — Şarj gerekli</div>';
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

function upsertVehicleMarker(vehicle) {
  const id = Number(vehicle.arac_id);
  vehiclesById.set(id, vehicle);

  const visible = matchesVehicleFilter(vehicle);
  let marker = vehicleMarkersById.get(id);

  if (!visible) {
    if (marker) {
      markerLayer.removeLayer(marker);
      vehicleMarkersById.delete(id);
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
    vehicleMarkersById.set(id, marker);
  }

  marker.bindPopup(buildPopupHtml(vehicle), { maxWidth: 260 });
  if (vehicle.durum === 'kiralandi') {
    marker.bindTooltip(`Kirada: ${escapeHtml(cleanModelName(vehicle.model))} (#${id})`, { direction: 'top' });
  } else if (vehicle.durum === 'bakim') {
    marker.bindTooltip(`Bakımda (#${id})`, { direction: 'top' });
  }
}

function applyVehicleFilter(filter) {
  activeVehicleFilter = filter;
  document.querySelectorAll('.dk-filter-chip').forEach((chip) => {
    chip.classList.toggle('is-active', chip.getAttribute('data-filter') === filter);
  });

  markerLayer.clearLayers();
  vehicleMarkersById.clear();
  for (const vehicle of vehiclesById.values()) {
    upsertVehicleMarker(vehicle);
  }
}

function focusVehicleOnMap(aracId) {
  const id = Number(aracId);
  const vehicle = vehiclesById.get(id);
  if (!vehicle) return;

  if (!matchesVehicleFilter(vehicle)) {
    applyVehicleFilter('all');
  }

  map.flyTo([vehicle.enlem, vehicle.boylam], 16, { duration: 0.6 });
  setTimeout(() => {
    const marker = vehicleMarkersById.get(id);
    if (marker) marker.openPopup();
  }, 450);
}

function clearVehicleRoute() {
  routeLayer.clearLayers();
  const clearBtn = document.getElementById('clear-route-btn');
  if (clearBtn) {
    clearBtn.classList.add('d-none');
  }
}

async function showVehicleRoute(aracId, label = '') {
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

    if (clearBtn) {
      clearBtn.classList.remove('d-none');
    }

    const mapEl = document.getElementById('mapid');
    if (mapEl) {
      mapEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  } catch (error) {
    console.error('Sürüş rotası yüklenirken hata:', error);
  }
}

async function loadVehicleMarkers() {
  try {
    const response = await apiFetch('/araclar/konum');
    if (!response.ok) throw new Error(`API Hatası: ${response.status}`);

    const vehicles = await response.json();
    vehiclesById.clear();
    markerLayer.clearLayers();
    vehicleMarkersById.clear();
    vehicles.forEach(upsertVehicleMarker);
  } catch (error) {
    console.error('Marker yüklenirken hata:', error);
  }
}

const zoneDrawLayer = L.layerGroup().addTo(map);
let isDrawingZone = false;
let zoneDrawPoints = [];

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
  if (finishBtn) {
    finishBtn.disabled = zoneDrawPoints.length < 3;
  }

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

function startZoneDrawing() {
  if (!currentUser || currentUser.rol !== 'admin') return;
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

function cancelZoneDrawing() {
  isDrawingZone = false;
  zoneDrawPoints = [];
  zoneDrawLayer.clearLayers();
  const bar = document.getElementById('zone-draw-bar');
  if (bar) bar.classList.add('d-none');
  const mapEl = document.getElementById('mapid');
  if (mapEl) mapEl.style.cursor = '';
}

function undoZoneDrawPoint() {
  if (zoneDrawPoints.length > 0) {
    zoneDrawPoints.pop();
    renderZoneDrawPreview();
  }
}

function openZoneEditorModal() {
  if (zoneDrawPoints.length < 3) return;
  clearBoxError('zone-editor-error');
  document.getElementById('zone-editor-name').value = '';
  document.getElementById('zone-editor-type').value = 'yasak_park';
  document.getElementById('zone-editor-speed').value = '';
  document.getElementById('zone-editor-points-summary').textContent = `${zoneDrawPoints.length} köşeli poligon PostGIS (SRID 4326) olarak kaydedilecek.`;
  $('#zoneEditorModal').modal('show');
}

async function submitZoneEditor() {
  clearBoxError('zone-editor-error');
  const bolgeAdi = document.getElementById('zone-editor-name').value.trim();
  const bolgeTipi = document.getElementById('zone-editor-type').value;
  const maxHizRaw = document.getElementById('zone-editor-speed').value;

  const payload = {
    bolgeAdi,
    bolgeTipi,
    points: zoneDrawPoints,
  };
  if (maxHizRaw !== '') {
    payload.maxHizKmh = Number(maxHizRaw);
  }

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
    await Promise.all([loadGeofenceZones(), loadAdminPanel()]);
  } catch {
    showBoxError('zone-editor-error', 'Sunucuya bağlanılamadı.');
  } finally {
    btn.disabled = false;
  }
}

// ============================================================================
// 5. Harita Tıklama: Geofence & En Yakın Müsait Araçlar
// ============================================================================

map.on('click', async (e) => {
  if (isDrawingZone) {
    zoneDrawPoints.push([Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))]);
    renderZoneDrawPreview();
    return;
  }

  locationMarkerGroup.clearLayers();

  const { lat, lng: lon } = e.latlng;
  selectedDropoffCoords = { lat, lon };
  for (const [id, marker] of vehicleMarkersById.entries()) {
    const v = vehiclesById.get(id);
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
        banner.textContent = zoneInfo.reason || 'Bu noktaya park edilemez';
      } else if (zoneInfo.inLowSpeedZone) {
        banner.className = 'dk-zone-banner dk-zone-banner--warn';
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

// ============================================================================
// 6. Kiralama Başlatma & Bitirme Modalları
// ============================================================================

function openRentalModal(aracId) {
  if (!currentUser) {
    openAuthModal('login');
    return;
  }

  clearBoxError('rental-form-error');
  document.getElementById('modal-arac-id').textContent = `#${aracId}`;
  document.getElementById('modal-arac-id').dataset.rawId = aracId;
  document.getElementById('modal-auth-user').textContent = `${currentUser.adSoyad} (${currentUser.eposta})`;
  document.getElementById('modal-mode').value = 'Standart';
  $('#rentalModal').modal('show');
}

async function confirmRentalModal() {
  clearBoxError('rental-form-error');

  const idEl = document.getElementById('modal-arac-id');
  const aracId = Number.parseInt(idEl.dataset.rawId || idEl.textContent.replace('#', ''), 10);
  const surusModu = document.getElementById('modal-mode').value;

  const submitBtn = document.getElementById('confirm-rental-btn');
  submitBtn.disabled = true;

  try {
    const res = await apiFetch('/kiralamalar/baslat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aracId, surusModu }),
    });

    const data = await res.json();
    if (!res.ok) {
      showBoxError('rental-form-error', data.message || `Sunucu hatası (${res.status})`);
      return;
    }

    $('#rentalModal').modal('hide');

    document.getElementById('success-kiralama-id').textContent = `#${data.kiralamaId ?? '-'}`;
    document.getElementById('success-arac-id').textContent = `#${data.aracId ?? aracId}`;
    document.getElementById('success-drive-mode').textContent = data.surusModu ?? surusModu;
    document.getElementById('success-user-name').textContent = currentUser.adSoyad;
    document.getElementById('success-user-email').textContent = currentUser.eposta;
    document.getElementById('success-user-phone').textContent = currentUser.telefon || '-';
    document.getElementById('success-start-time').textContent = new Date().toLocaleTimeString('tr-TR');

    $('#successModal').modal('show');
    await Promise.all([loadDashboardData(), loadVehicleMarkers(), loadWalletData(), loadAdminPanel()]);
  } catch (err) {
    console.error('Kiralama başlatma hatası:', err);
    showBoxError('rental-form-error', 'Sunucuya bağlanılamadı. Lütfen tekrar deneyin.');
  } finally {
    submitBtn.disabled = false;
  }
}

function openEndRentalModal(kiralamaId, aracId, sureDakika) {
  clearBoxError('end-rental-error');
  pendingRentalData = { kiralamaId, aracId };
  document.getElementById('confirm-kiralama-id').textContent = `#${kiralamaId}`;
  document.getElementById('confirm-sure-dakika').textContent = `${sureDakika} dk`;
  const parkEl = document.getElementById('confirm-park-coords');
  if (selectedDropoffCoords) {
    parkEl.textContent = `Seçilen park noktası: ${selectedDropoffCoords.lat.toFixed(5)}, ${selectedDropoffCoords.lon.toFixed(5)} (Geofence doğrulaması yapılacak)`;
  } else {
    parkEl.textContent = 'Park noktası seçilmedi — aracın mevcut konumu korunacak.';
  }
  $('#confirmEndRentalModal').modal('show');
}

async function confirmEndRental() {
  if (!pendingRentalData) return;
  clearBoxError('end-rental-error');

  const { kiralamaId, aracId } = pendingRentalData;
  const confirmBtn = document.getElementById('confirm-end-rental-btn');
  confirmBtn.disabled = true;

  const payload = {
    kiralamaId: Number(kiralamaId),
    aracId: Number(aracId),
  };
  if (selectedDropoffCoords) {
    payload.lat = selectedDropoffCoords.lat;
    payload.lon = selectedDropoffCoords.lon;
  }

  try {
    const res = await apiFetch('/kiralamalar/bitir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      showBoxError('end-rental-error', data.message || `Kiralama bitirilemedi (${res.status})`);
      return;
    }

    $('#confirmEndRentalModal').modal('hide');
    document.getElementById('end-kiralama-id').textContent = `#${data.kiralamaId}`;
    document.getElementById('end-sure-dakika').textContent = `${data.sureDakika} dk`;
    document.getElementById('end-toplam-ucret').textContent = data.toplamUcret || '-';
    $('#endRentalSuccessModal').modal('show');

    pendingRentalData = null;
    await Promise.all([loadDashboardData(), loadVehicleMarkers(), loadWalletData(), loadAdminPanel()]);
  } catch (err) {
    console.error('Kiralama bitirme hatası:', err);
    showBoxError('end-rental-error', 'Kiralama bitirilirken sunucu hatası oluştu.');
  } finally {
    confirmBtn.disabled = false;
  }
}

async function reserveVehicle(aracId) {
  if (!currentUser) {
    openAuthModal('login');
    return;
  }
  try {
    const res = await apiFetch(`/araclar/${aracId}/rezerve`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      alert(data.message || 'Araç rezerve edilemedi.');
      return;
    }
    await Promise.all([loadVehicleMarkers(), loadAdminPanel()]);
  } catch {
    alert('Sunucuya bağlanılamadı.');
  }
}

async function cancelVehicleReservation(aracId) {
  if (!currentUser) return;
  try {
    const res = await apiFetch(`/araclar/${aracId}/rezerve`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      alert(data.message || 'Rezervasyon iptal edilemedi.');
      return;
    }
    await Promise.all([loadVehicleMarkers(), loadAdminPanel()]);
  } catch {
    alert('Sunucuya bağlanılamadı.');
  }
}

// ============================================================================
// 7. Dashboard Verilerini Yükleme
// ============================================================================

function createStatusBadge(durum) {
  const span = document.createElement('span');
  if (durum === 'bos') {
    span.className = 'dk-badge dk-badge--success';
    span.textContent = 'Müsait';
  } else if (durum === 'rezerve') {
    span.className = 'dk-badge dk-badge--warn';
    span.textContent = 'Rezerve';
  } else if (durum === 'kiralandi') {
    span.className = 'dk-badge dk-badge--sky';
    span.textContent = 'Kirada';
  } else {
    span.className = 'dk-badge dk-badge--warn';
    span.textContent = 'Bakımda';
  }
  return span;
}

async function loadDashboardData() {
  try {
    const lowBatteryVehicles = await apiFetch('/bakim/dusuk-batarya')
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []);

    let activeRentals = [];
    let completedRentals = [];

    if (currentUser) {
      [activeRentals, completedRentals] = await Promise.all([
        apiFetch('/kiralamalar/aktif').then((r) => (r.ok ? r.json() : [])).catch(() => []),
        apiFetch('/kiralamalar/gecmis').then((r) => (r.ok ? r.json() : [])).catch(() => []),
      ]);
    }

    // 1. Kiralama Geçmişi
    document.getElementById('completed-rentals-count').textContent = completedRentals.length;
    const completedContainer = document.getElementById('completed-rental-list-container');
    completedContainer.textContent = '';

    if (!currentUser) {
      const msg = document.createElement('div');
      msg.className = 'dk-empty';
      msg.textContent = 'Kiralama geçmişinizi görmek için giriş yapın.';
      completedContainer.appendChild(msg);
    } else if (completedRentals.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'dk-list';

      completedRentals.slice(0, 8).forEach((rental) => {
        const li = document.createElement('li');
        li.className = 'dk-list-item dk-list-item--clickable';
        li.title = 'Sürüş rotasını haritada göster';
        li.addEventListener('click', () =>
          showVehicleRoute(rental.arac_id, cleanModelName(rental.kiralanan_arac))
        );

        const left = document.createElement('div');
        left.className = 'dk-list-main';
        left.textContent = `${cleanModelName(rental.kiralanan_arac)} (#${rental.arac_id})`;

        const right = document.createElement('span');
        right.className = 'dk-list-sub mono';
        right.textContent = rental.tahmini_fiyat || '-';

        li.appendChild(left);
        li.appendChild(right);
        ul.appendChild(li);
      });

      completedContainer.appendChild(ul);
    } else {
      const emptyMsg = document.createElement('div');
      emptyMsg.className = 'dk-empty';
      emptyMsg.textContent = 'Henüz tamamlanan sürüş yok.';
      completedContainer.appendChild(emptyMsg);
    }

    // 2. Aktif Kiralamalar Tablosu
    const activeBadge = document.getElementById('active-rentals-badge');
    if (activeBadge) activeBadge.textContent = activeRentals.length;

    const tbody = document.querySelector('#active-rentals-table tbody');
    tbody.textContent = '';

    if (!currentUser) {
      const row = tbody.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 7;
      cell.className = 'text-center text-muted py-4';
      cell.textContent = 'Aktif kiralamalarınızı görmek ve araç kiralamak için giriş yapın.';
    } else if (activeRentals.length === 0) {
      const row = tbody.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 7;
      cell.className = 'text-center text-muted py-4';
      cell.textContent = 'Şu anda aktif kiralama bulunmuyor.';
    } else {
      activeRentals.forEach((rental) => {
        const row = tbody.insertRow();

        const idCell = row.insertCell();
        idCell.className = 'mono';
        idCell.textContent = `#${rental.arac_id}`;

        row.insertCell().textContent = cleanModelName(rental.kiralanan_arac);
        row.insertCell().textContent = rental.kiralayan_kullanici;

        const modeCell = row.insertCell();
        const modeBadge = document.createElement('span');
        modeBadge.className = 'dk-badge dk-badge--muted';
        modeBadge.textContent = rental.surus_modu || 'Standart';
        modeCell.appendChild(modeBadge);

        const durCell = row.insertCell();
        durCell.className = 'mono';
        durCell.textContent = `${rental.sure_dakika || 1} dk`;

        const priceCell = row.insertCell();
        priceCell.className = 'mono font-weight-bold';
        priceCell.textContent = rental.tahmini_fiyat || '0.00 TL';

        const actionCell = row.insertCell();
        const actions = document.createElement('div');
        actions.className = 'dk-action-row';

        const routeButton = document.createElement('button');
        routeButton.type = 'button';
        routeButton.className = 'dk-btn dk-btn--outline';
        routeButton.title = 'Aracın GPS rotasını haritada göster';
        routeButton.textContent = 'Rota';
        routeButton.addEventListener('click', () =>
          showVehicleRoute(rental.arac_id, cleanModelName(rental.kiralanan_arac))
        );
        actions.appendChild(routeButton);

        const endButton = document.createElement('button');
        endButton.type = 'button';
        endButton.className = 'dk-btn dk-btn--danger-soft';
        endButton.textContent = 'Bitir';
        endButton.addEventListener('click', () =>
          openEndRentalModal(rental.kiralama_id, rental.arac_id, rental.sure_dakika || 1)
        );
        actions.appendChild(endButton);

        actionCell.appendChild(actions);
      });
    }

    // 3. Düşük Batarya Araçları (Tıklayınca haritada odaklanır)
    document.getElementById('low-battery-count').textContent = lowBatteryVehicles.length;
    const lowBatteryContainer = document.getElementById('low-battery-list-container');
    lowBatteryContainer.textContent = '';

    if (lowBatteryVehicles.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'dk-list';

      lowBatteryVehicles.forEach((vehicle) => {
        const li = document.createElement('li');
        li.className = 'dk-list-item dk-list-item--clickable';
        li.title = 'Haritada scooter konumuna git';
        li.addEventListener('click', () => focusVehicleOnMap(vehicle.arac_id));

        const left = document.createElement('div');
        left.className = 'dk-list-main';
        left.textContent = `${cleanModelName(vehicle.model)} (#${vehicle.arac_id})`;

        const badge = document.createElement('span');
        badge.className = 'dk-badge dk-badge--danger';
        badge.textContent = `${Math.round(Number(vehicle.batarya_seviyesi))}%`;

        li.appendChild(left);
        li.appendChild(badge);
        ul.appendChild(li);
      });

      lowBatteryContainer.appendChild(ul);
    } else {
      const okMsg = document.createElement('div');
      okMsg.className = 'dk-empty';
      okMsg.textContent = 'Tüm scooterlar yeterli şarj seviyesinde.';
      lowBatteryContainer.appendChild(okMsg);
    }
  } catch (error) {
    console.error('Dashboard veri yükleme hatası:', error);
  }
}

// ============================================================================
// 8. Sanal Cüzdan & Admin Filo Yönetimi
// ============================================================================

async function loadWalletData() {
  if (!currentUser) return;
  clearBoxError('wallet-error');

  try {
    const res = await apiFetch('/cuzdan');
    if (!res.ok) return;
    const data = await res.json();

    currentUser.bakiye = data.bakiye;
    document.getElementById('header-wallet-balance').textContent = data.bakiye_tl;
    document.getElementById('wallet-modal-balance').textContent = data.bakiye_tl;

    const listEl = document.getElementById('wallet-tx-list');
    listEl.textContent = '';

    if (!data.islemler || data.islemler.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dk-empty';
      empty.textContent = 'Henüz cüzdan hareketi bulunmuyor.';
      listEl.appendChild(empty);
      return;
    }

    const ul = document.createElement('ul');
    ul.className = 'dk-list';

    data.islemler.forEach((tx) => {
      const li = document.createElement('li');
      li.className = 'dk-list-item';

      const left = document.createElement('div');
      left.className = 'dk-list-main';
      left.textContent = tx.aciklama || tx.islem_tipi;

      const right = document.createElement('span');
      const isCredit = tx.islem_tipi === 'yukleme' || tx.islem_tipi === 'iade';
      right.className = isCredit ? 'dk-badge dk-badge--success' : 'dk-badge dk-badge--danger';
      right.textContent = `${isCredit ? '+' : '-'}${tx.tutar_tl}`;

      li.appendChild(left);
      li.appendChild(right);
      ul.appendChild(li);
    });

    listEl.appendChild(ul);
  } catch (err) {
    console.error('Cüzdan verisi alınamadı:', err);
  }
}

async function topUpWallet(tutar) {
  clearBoxError('wallet-error');
  if (!Number.isFinite(tutar) || tutar < 10 || tutar > 5000) {
    showBoxError('wallet-error', 'Lütfen 10 TL ile 5000 TL arasında bir tutar girin.');
    return;
  }

  try {
    const res = await apiFetch('/cuzdan/yukle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tutar }),
    });
    const data = await res.json();
    if (!res.ok) {
      showBoxError('wallet-error', data.message || 'Bakiye yüklenemedi.');
      return;
    }

    document.getElementById('wallet-custom-amount').value = '';
    await loadWalletData();
  } catch {
    showBoxError('wallet-error', 'Sunucuya bağlanılamadı.');
  }
}

let cachedServiceTeams = [];
let cachedOpsEvents = [];

async function loadAdminPanel() {
  if (!currentUser || currentUser.rol !== 'admin') return;

  try {
    const [summaryRes, vehiclesRes, serviceRes, simRes, zonesRes, analyticsRes] = await Promise.all([
      apiFetch('/admin/ozet'),
      apiFetch('/araclar/konum'),
      apiFetch('/admin/servis'),
      apiFetch('/admin/simulasyon'),
      apiFetch('/admin/bolgeler'),
      apiFetch('/admin/analitik'),
    ]);

    if (summaryRes.ok) {
      const summary = await summaryRes.json();
      document.getElementById('kpi-total').textContent = summary.toplam_arac;
      document.getElementById('kpi-available').textContent = summary.musait_arac;
      document.getElementById('kpi-rented').textContent = summary.kiradaki_arac;
      document.getElementById('kpi-maintenance').textContent = summary.bakimdaki_arac;
      document.getElementById('kpi-revenue').textContent = summary.toplam_gelir_tl;
    }

    if (vehiclesRes.ok) {
      const vehicles = await vehiclesRes.json();
      const tbody = document.querySelector('#admin-fleet-table tbody');
      tbody.textContent = '';

      vehicles.forEach((v) => {
        const row = tbody.insertRow();

        const idCell = row.insertCell();
        idCell.className = 'mono';
        idCell.textContent = `#${v.arac_id}`;

        row.insertCell().textContent = cleanModelName(v.model);
        row.insertCell().textContent = v.tur_adi;
        row.insertCell().appendChild(createStatusBadge(v.durum));

        const batCell = row.insertCell();
        batCell.className = 'mono';
        batCell.textContent =
          v.batarya_seviyesi !== null && v.batarya_seviyesi !== undefined
            ? `${Math.round(Number(v.batarya_seviyesi))}%`
            : '—';

        const actionCell = row.insertCell();
        actionCell.className = 'd-flex flex-wrap';
        actionCell.style.gap = '6px';

        if (v.tur_adi === 'Scooter') {
          const chargeBtn = document.createElement('button');
          chargeBtn.type = 'button';
          chargeBtn.className = 'dk-btn dk-btn--ghost dk-btn--sm';
          chargeBtn.textContent = 'Şarj %100';
          chargeBtn.addEventListener('click', () => adminChargeVehicle(v.arac_id));
          actionCell.appendChild(chargeBtn);
        }

        if (v.durum !== 'kiralandi') {
          const targetStatus = v.durum === 'bakim' ? 'bos' : 'bakim';
          const statusBtn = document.createElement('button');
          statusBtn.type = 'button';
          statusBtn.className = 'dk-btn dk-btn--ghost dk-btn--sm';
          statusBtn.textContent = targetStatus === 'bakim' ? 'Bakıma Al' : 'Hizmete Al';
          statusBtn.addEventListener('click', () => adminSetVehicleStatus(v.arac_id, targetStatus));
          actionCell.appendChild(statusBtn);

          const ticketBtn = document.createElement('button');
          ticketBtn.type = 'button';
          ticketBtn.className = 'dk-btn dk-btn--ghost dk-btn--sm';
          ticketBtn.textContent = 'Servis Aç';
          ticketBtn.addEventListener('click', () => openServiceTicketModal(v.arac_id));
          actionCell.appendChild(ticketBtn);
        }
      });
    }

    if (serviceRes.ok) {
      const serviceData = await serviceRes.json();
      cachedServiceTeams = serviceData.ekipler || [];
      renderServiceTeams(cachedServiceTeams);
      renderServiceTickets(serviceData.talepler || []);
    }

    if (simRes.ok) {
      const simData = await simRes.json();
      renderSimulationStatus(Boolean(simData.active), simData.intervalMs);
      cachedOpsEvents = Array.isArray(simData.events) ? simData.events : [];
      renderOpsEventFeed(cachedOpsEvents);
    }

    if (zonesRes.ok) {
      const zones = await zonesRes.json();
      renderAdminZones(zones);
    }

    if (analyticsRes.ok) {
      const analyticsData = await analyticsRes.json();
      renderAnalyticsPanel(analyticsData);
    }
  } catch (err) {
    console.error('Admin panel yüklenemedi:', err);
  }
}

function renderAnalyticsPanel(data) {
  const dailyEl = document.getElementById('analytics-daily-chart');
  const topEl = document.getElementById('analytics-top-vehicles');

  if (dailyEl) {
    dailyEl.textContent = '';
    const daily = Array.isArray(data.daily) ? data.daily : [];
    if (daily.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dk-empty';
      empty.textContent = 'Henüz günlük kiralama verisi yok.';
      dailyEl.appendChild(empty);
    } else {
      const maxRev = Math.max(1, ...daily.map((d) => Number(d.gelir) || 0));
      daily.slice(-7).forEach((d) => {
        const row = document.createElement('div');
        row.className = 'dk-bar-row';
        const pct = Math.max(6, Math.round(((Number(d.gelir) || 0) / maxRev) * 100));

        const label = document.createElement('span');
        label.className = 'mono text-muted';
        label.textContent = d.gun.slice(5);

        const track = document.createElement('div');
        track.className = 'dk-bar-track';
        const fill = document.createElement('div');
        fill.className = 'dk-bar-fill';
        fill.style.width = `${pct}%`;
        track.appendChild(fill);

        const val = document.createElement('span');
        val.className = 'mono text-right font-weight-bold';
        val.textContent = `${Number(d.gelir).toFixed(0)} TL`;

        row.appendChild(label);
        row.appendChild(track);
        row.appendChild(val);
        dailyEl.appendChild(row);
      });
    }
  }

  if (topEl) {
    topEl.textContent = '';
    const topVehicles = Array.isArray(data.topVehicles) ? data.topVehicles : [];
    if (topVehicles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dk-empty';
      empty.textContent = 'Araç kullanım verisi bulunamadı.';
      topEl.appendChild(empty);
    } else {
      const maxRides = Math.max(1, ...topVehicles.map((v) => Number(v.surusSayisi) || 0));
      topVehicles.forEach((v) => {
        const row = document.createElement('div');
        row.className = 'dk-bar-row';
        const pct = Math.max(8, Math.round(((Number(v.surusSayisi) || 0) / maxRides) * 100));

        const label = document.createElement('span');
        label.className = 'text-truncate';
        label.title = `${cleanModelName(v.model)} (#${v.aracId})`;
        label.textContent = `#${v.aracId} ${cleanModelName(v.model)}`;

        const track = document.createElement('div');
        track.className = 'dk-bar-track';
        const fill = document.createElement('div');
        fill.className = 'dk-bar-fill dk-bar-fill--sky';
        fill.style.width = `${pct}%`;
        track.appendChild(fill);

        const val = document.createElement('span');
        val.className = 'mono text-right';
        val.textContent = `${v.surusSayisi} sürüş`;

        row.appendChild(label);
        row.appendChild(track);
        row.appendChild(val);
        topEl.appendChild(row);
      });
    }
  }
}

async function exportAnalyticsReport(format) {
  try {
    const res = await apiFetch(`/admin/analitik/rapor?format=${encodeURIComponent(format)}`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'json' ? 'drivekeep-rapor.json' : 'drivekeep-rapor.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error('Rapor dışa aktarılamadı:', err);
  }
}

function renderAdminZones(zones) {
  const countEl = document.getElementById('admin-zones-count');
  if (countEl) countEl.textContent = zones.length;

  const tbody = document.querySelector('#admin-zones-table tbody');
  if (!tbody) return;
  tbody.textContent = '';

  zones.forEach((zone) => {
    const row = tbody.insertRow();
    const idCell = row.insertCell();
    idCell.className = 'mono';
    idCell.textContent = `#${zone.bolge_id}`;

    row.insertCell().textContent = zone.bolge_adi;

    const typeCell = row.insertCell();
    const typeBadge = document.createElement('span');
    typeBadge.className =
      zone.bolge_tipi === 'yasak_park'
        ? 'dk-badge dk-badge--danger'
        : zone.bolge_tipi === 'dusuk_hiz'
          ? 'dk-badge dk-badge--warn'
          : 'dk-badge dk-badge--success';
    typeBadge.textContent =
      zone.bolge_tipi === 'yasak_park'
        ? 'Yasak Park'
        : zone.bolge_tipi === 'dusuk_hiz'
          ? 'Düşük Hız'
          : 'Hizmet Alanı';
    typeCell.appendChild(typeBadge);

    const speedCell = row.insertCell();
    speedCell.className = 'mono';
    speedCell.textContent = zone.max_hiz_kmh ? `${zone.max_hiz_kmh} km/s` : '—';

    const statusCell = row.insertCell();
    const stBadge = document.createElement('span');
    stBadge.className = zone.aktif ? 'dk-badge dk-badge--success' : 'dk-badge dk-badge--muted';
    stBadge.textContent = zone.aktif ? 'Aktif' : 'Pasif';
    statusCell.appendChild(stBadge);

    const actionCell = row.insertCell();
    const actions = document.createElement('div');
    actions.className = 'dk-action-row';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'dk-btn dk-btn--ghost dk-btn--sm';
    toggleBtn.textContent = zone.aktif ? 'Pasifleştir' : 'Aktifleştir';
    toggleBtn.addEventListener('click', () => adminToggleZone(zone.bolge_id, !zone.aktif));
    actions.appendChild(toggleBtn);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'dk-btn dk-btn--danger-soft dk-btn--sm';
    delBtn.textContent = 'Sil';
    delBtn.addEventListener('click', () => adminDeleteZone(zone.bolge_id));
    actions.appendChild(delBtn);

    actionCell.appendChild(actions);
  });
}

async function adminToggleZone(bolgeId, aktif) {
  const res = await apiFetch(`/admin/bolgeler/${bolgeId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ aktif }),
  });
  if (res.ok) {
    await Promise.all([loadGeofenceZones(), loadAdminPanel()]);
  }
}

async function adminDeleteZone(bolgeId) {
  const res = await apiFetch(`/admin/bolgeler/${bolgeId}`, {
    method: 'DELETE',
  });
  if (res.ok) {
    await Promise.all([loadGeofenceZones(), loadAdminPanel()]);
  }
}

function renderSimulationStatus(active, intervalMs = 7000) {
  const toggle = document.getElementById('demo-traffic-toggle');
  const statusEl = document.getElementById('demo-traffic-status');
  const labelEl = document.getElementById('demo-traffic-label');

  if (toggle) toggle.checked = Boolean(active);
  if (statusEl) {
    statusEl.className = active ? 'dk-badge dk-badge--success' : 'dk-badge dk-badge--muted';
    statusEl.textContent = active
      ? `Aktif (${Math.round(Number(intervalMs || 7000) / 1000)} sn)`
      : 'Kapalı';
  }
  if (labelEl) {
    labelEl.textContent = active ? 'Çalışıyor' : 'Başlat';
  }
}

function renderOpsEventFeed(events) {
  const countEl = document.getElementById('ops-events-count');
  if (countEl) countEl.textContent = events.length;

  const container = document.getElementById('ops-event-feed');
  if (!container) return;
  container.textContent = '';

  if (!events || events.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'dk-empty';
    empty.textContent = 'Henüz canlı operasyon olayı kaydedilmedi.';
    container.appendChild(empty);
    return;
  }

  const ul = document.createElement('ul');
  ul.className = 'dk-ops-list';

  events.slice(0, 40).forEach((entry) => {
    const li = document.createElement('li');
    li.className = 'dk-ops-item';

    const main = document.createElement('div');
    main.className = 'dk-ops-main';

    const dot = document.createElement('span');
    dot.className =
      entry.level === 'success'
        ? 'dk-ops-dot dk-ops-dot--success'
        : entry.level === 'warning'
          ? 'dk-ops-dot dk-ops-dot--warning'
          : entry.level === 'danger'
            ? 'dk-ops-dot dk-ops-dot--danger'
            : 'dk-ops-dot';

    const msg = document.createElement('span');
    msg.textContent = entry.message || '';

    main.appendChild(dot);
    main.appendChild(msg);

    const time = document.createElement('span');
    time.className = 'dk-ops-time mono';
    time.textContent = entry.timestamp
      ? new Date(entry.timestamp).toLocaleTimeString('tr-TR')
      : '';

    li.appendChild(main);
    li.appendChild(time);
    ul.appendChild(li);
  });

  container.appendChild(ul);
}

function prependOpsEvent(entry) {
  if (!entry || !currentUser || currentUser.rol !== 'admin') return;
  if (cachedOpsEvents.some((item) => item.id === entry.id)) return;
  cachedOpsEvents.unshift(entry);
  if (cachedOpsEvents.length > 40) {
    cachedOpsEvents.length = 40;
  }
  renderOpsEventFeed(cachedOpsEvents);
}

async function toggleDemoTraffic(active) {
  const toggle = document.getElementById('demo-traffic-toggle');
  if (toggle) toggle.disabled = true;

  try {
    const res = await apiFetch('/admin/simulasyon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: Boolean(active) }),
    });
    if (res.ok) {
      const data = await res.json();
      renderSimulationStatus(Boolean(data.active), data.intervalMs);
      if (Array.isArray(data.events)) {
        cachedOpsEvents = data.events;
        renderOpsEventFeed(cachedOpsEvents);
      }
    } else if (toggle) {
      toggle.checked = !active;
    }
  } catch (err) {
    console.error('Demo trafik durumu değiştirilemedi:', err);
    if (toggle) toggle.checked = !active;
  } finally {
    if (toggle) toggle.disabled = false;
  }
}

function renderServiceTeams(teams) {
  const container = document.getElementById('service-teams-grid');
  if (!container) return;
  container.textContent = '';

  teams.forEach((team) => {
    const card = document.createElement('div');
    card.className = 'dk-team-card';

    const name = document.createElement('div');
    name.className = 'dk-team-name';
    name.textContent = team.ekip_adi;

    const specialty = document.createElement('div');
    specialty.className = 'dk-team-meta';
    specialty.textContent = `${team.uzmanlik} · Sorumlu: ${team.sorumlu_ad}`;

    const actions = document.createElement('div');
    actions.className = 'dk-team-actions';

    const telLink = document.createElement('a');
    telLink.className = 'dk-team-link mono';
    telLink.href = `tel:${team.telefon.replace(/\s+/g, '')}`;
    telLink.textContent = team.telefon;

    const mailLink = document.createElement('a');
    mailLink.className = 'dk-team-link';
    mailLink.href = `mailto:${team.eposta}?subject=${encodeURIComponent('DriveKeep Servis Talebi')}`;
    mailLink.textContent = 'E-Posta';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'dk-team-link';
    copyBtn.textContent = 'Kopyala';
    copyBtn.addEventListener('click', () => {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(`${team.ekip_adi} | ${team.sorumlu_ad} | ${team.telefon} | ${team.eposta}`);
        copyBtn.textContent = 'Kopyalandı';
        setTimeout(() => {
          copyBtn.textContent = 'Kopyala';
        }, 1500);
      }
    });

    actions.appendChild(telLink);
    actions.appendChild(mailLink);
    actions.appendChild(copyBtn);

    card.appendChild(name);
    card.appendChild(specialty);
    card.appendChild(actions);
    container.appendChild(card);
  });
}

function renderServiceTickets(tickets) {
  const openCount = tickets.filter((t) => t.durum !== 'tamamlandi').length;
  const countEl = document.getElementById('open-tickets-count');
  if (countEl) countEl.textContent = openCount;

  const tbody = document.querySelector('#admin-service-table tbody');
  if (!tbody) return;
  tbody.textContent = '';

  if (tickets.length === 0) {
    const row = tbody.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 7;
    cell.className = 'text-center text-muted py-4';
    cell.textContent = 'Henüz servis talebi bulunmuyor.';
    return;
  }

  tickets.forEach((ticket) => {
    const row = tbody.insertRow();

    const idCell = row.insertCell();
    idCell.className = 'mono';
    idCell.textContent = `#${ticket.talep_id}`;

    row.insertCell().textContent = `${cleanModelName(ticket.arac_model)} (#${ticket.arac_id})`;

    const issueCell = row.insertCell();
    const prioBadge = document.createElement('span');
    prioBadge.className =
      ticket.oncelik === 'kritik'
        ? 'dk-badge dk-badge--danger ml-1'
        : ticket.oncelik === 'orta'
          ? 'dk-badge dk-badge--warn ml-1'
          : 'dk-badge dk-badge--muted ml-1';
    prioBadge.textContent = ticket.oncelik;
    issueCell.textContent = ticket.ariza_tipi;
    issueCell.appendChild(prioBadge);

    const teamCell = row.insertCell();
    teamCell.textContent = ticket.ekip_adi ? `${ticket.ekip_adi}` : 'Atanmadı';

    const statusCell = row.insertCell();
    const stBadge = document.createElement('span');
    stBadge.className =
      ticket.durum === 'tamamlandi'
        ? 'dk-badge dk-badge--success'
        : ticket.durum === 'serviste'
          ? 'dk-badge dk-badge--sky'
          : 'dk-badge dk-badge--warn';
    stBadge.textContent =
      ticket.durum === 'tamamlandi' ? 'Tamamlandı' : ticket.durum === 'serviste' ? 'Serviste' : 'Açık';
    statusCell.appendChild(stBadge);

    const noteCell = row.insertCell();
    noteCell.style.maxWidth = '240px';
    noteCell.style.overflow = 'hidden';
    noteCell.style.textOverflow = 'ellipsis';
    noteCell.title = ticket.aciklama || '';
    noteCell.textContent = ticket.aciklama || '—';

    const actionCell = row.insertCell();
    actionCell.className = 'd-flex';
    actionCell.style.gap = '6px';

    if (ticket.durum === 'acik') {
      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'dk-btn dk-btn--ghost dk-btn--sm';
      startBtn.textContent = 'Servise Al';
      startBtn.addEventListener('click', () => updateServiceTicketStatus(ticket.talep_id, 'serviste', false));
      actionCell.appendChild(startBtn);
    }

    if (ticket.durum !== 'tamamlandi') {
      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'dk-btn dk-btn--primary dk-btn--sm';
      doneBtn.textContent = ticket.arac_turu === 'Scooter' ? 'Tamamla & Şarj Et' : 'Tamamla';
      doneBtn.addEventListener('click', () =>
        updateServiceTicketStatus(ticket.talep_id, 'tamamlandi', ticket.arac_turu === 'Scooter')
      );
      actionCell.appendChild(doneBtn);
    } else {
      actionCell.textContent = '—';
    }
  });
}

function openServiceTicketModal(preselectAracId = null) {
  clearBoxError('service-ticket-error');

  const vehicleSelect = document.getElementById('service-vehicle-select');
  vehicleSelect.textContent = '';
  const selectableVehicles = Array.from(vehiclesById.values()).filter((v) => v.durum !== 'kiralandi');
  selectableVehicles.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v.arac_id;
    const bat = v.batarya_seviyesi !== null && v.batarya_seviyesi !== undefined ? ` · %${Math.round(Number(v.batarya_seviyesi))}` : '';
    opt.textContent = `#${v.arac_id} ${cleanModelName(v.model)} (${v.tur_adi}${bat})`;
    if (preselectAracId && Number(v.arac_id) === Number(preselectAracId)) {
      opt.selected = true;
    }
    vehicleSelect.appendChild(opt);
  });

  const teamSelect = document.getElementById('service-team-select');
  teamSelect.textContent = '';
  cachedServiceTeams.forEach((team) => {
    const opt = document.createElement('option');
    opt.value = team.ekip_id;
    opt.textContent = `${team.ekip_adi} (${team.sorumlu_ad})`;
    teamSelect.appendChild(opt);
  });

  document.getElementById('service-notes').value = '';
  $('#serviceTicketModal').modal('show');
}

async function submitServiceTicket() {
  clearBoxError('service-ticket-error');
  const aracId = Number(document.getElementById('service-vehicle-select').value);
  const ekipId = Number(document.getElementById('service-team-select').value) || null;
  const arizaTipi = document.getElementById('service-issue-type').value;
  const oncelik = document.getElementById('service-priority').value;
  const aciklama = document.getElementById('service-notes').value.trim();

  try {
    const res = await apiFetch('/admin/servis/talepler', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aracId, ekipId, arizaTipi, oncelik, aciklama }),
    });
    const data = await res.json();
    if (!res.ok) {
      showBoxError('service-ticket-error', data.message || 'Servis talebi oluşturulamadı.');
      return;
    }
    $('#serviceTicketModal').modal('hide');
    await Promise.all([loadVehicleMarkers(), loadDashboardData(), loadAdminPanel()]);
  } catch {
    showBoxError('service-ticket-error', 'Sunucuya bağlanılamadı.');
  }
}

async function updateServiceTicketStatus(talepId, durum, sarjEt) {
  const res = await apiFetch(`/admin/servis/talepler/${talepId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ durum, sarjEt }),
  });
  if (res.ok) {
    await Promise.all([loadVehicleMarkers(), loadDashboardData(), loadAdminPanel()]);
  }
}

async function adminChargeVehicle(aracId) {
  const res = await apiFetch(`/admin/araclar/${aracId}/sarj`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bataryaSeviyesi: 100 }),
  });
  if (res.ok) {
    await Promise.all([loadVehicleMarkers(), loadDashboardData(), loadAdminPanel()]);
  }
}

async function adminSetVehicleStatus(aracId, durum) {
  const res = await apiFetch(`/admin/araclar/${aracId}/durum`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ durum }),
  });
  if (res.ok) {
    await Promise.all([loadVehicleMarkers(), loadDashboardData(), loadAdminPanel()]);
  }
}

async function submitAddVehicle() {
  clearBoxError('add-vehicle-error');
  const model = document.getElementById('new-vehicle-model').value.trim();
  const turId = Number(document.getElementById('new-vehicle-type').value);
  const batteryRaw = document.getElementById('new-vehicle-battery').value;
  const lat = Number(document.getElementById('new-vehicle-lat').value);
  const lon = Number(document.getElementById('new-vehicle-lon').value);

  const payload = {
    model,
    turId,
    fiyatModelId: turId,
    bataryaSeviyesi: turId === 1 ? Number(batteryRaw) : null,
    lat,
    lon,
  };

  try {
    const res = await apiFetch('/admin/araclar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      showBoxError('add-vehicle-error', data.message || 'Araç eklenemedi.');
      return;
    }

    $('#addVehicleModal').modal('hide');
    await Promise.all([loadVehicleMarkers(), loadDashboardData(), loadAdminPanel()]);
  } catch {
    showBoxError('add-vehicle-error', 'Sunucuya bağlanılamadı.');
  }
}

// ============================================================================
// 9. Event Dinleyicileri
// ============================================================================

function initEventListeners() {
  document.getElementById('open-login-btn').addEventListener('click', () => openAuthModal('login'));
  document.getElementById('open-register-btn').addEventListener('click', () => openAuthModal('register'));
  document.getElementById('tab-login-btn').addEventListener('click', () => setAuthModalMode('login'));
  document.getElementById('tab-register-btn').addEventListener('click', () => setAuthModalMode('register'));
  document.getElementById('auth-submit-btn').addEventListener('click', submitAuthForm);
  document.getElementById('logout-btn').addEventListener('click', logoutUser);

  document.getElementById('fill-demo-user').addEventListener('click', () => {
    document.getElementById('login-email').value = 'ayse.yilmaz@example.com';
    document.getElementById('login-password').value = 'Demo123!';
  });

  document.getElementById('fill-demo-admin').addEventListener('click', () => {
    document.getElementById('login-email').value = 'admin@drivekeep.local';
    document.getElementById('login-password').value = 'Admin123!';
  });

  document.getElementById('register-phone').addEventListener('input', (e) => {
    let digits = e.target.value.replace(/\D/g, '');
    if (digits.length > 0 && digits[0] !== '0') digits = '0' + digits;
    digits = digits.substring(0, 11);

    let formatted = '';
    if (digits.length > 0) formatted += '(' + digits.substring(0, 4);
    if (digits.length >= 5) formatted += ') ' + digits.substring(4, 7);
    if (digits.length >= 8) formatted += '-' + digits.substring(7, 9);
    if (digits.length >= 10) formatted += '-' + digits.substring(9, 11);
    e.target.value = formatted;
  });

  // Harita içi filtre butonları ve merkeze dön
  document.querySelectorAll('.dk-filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      applyVehicleFilter(chip.getAttribute('data-filter') || 'all');
    });
  });

  document.getElementById('recenter-map-btn').addEventListener('click', () => {
    map.flyTo([AMASYA_LAT, AMASYA_LON], 14, { duration: 0.6 });
  });

  const clearRouteBtn = document.getElementById('clear-route-btn');
  if (clearRouteBtn) {
    clearRouteBtn.addEventListener('click', clearVehicleRoute);
  }

  // Leaflet popup "Kirala / Rezerve Et / Rezervi İptal Et" delegation
  document.addEventListener('click', (e) => {
    const rentBtn = e.target.closest('.rent-vehicle-btn');
    if (rentBtn) {
      const aracId = rentBtn.getAttribute('data-arac-id');
      if (aracId) {
        map.closePopup();
        openRentalModal(aracId);
      }
      return;
    }

    const reserveBtn = e.target.closest('.reserve-vehicle-btn');
    if (reserveBtn) {
      const aracId = reserveBtn.getAttribute('data-arac-id');
      if (aracId) {
        map.closePopup();
        reserveVehicle(aracId);
      }
      return;
    }

    const cancelReserveBtn = e.target.closest('.cancel-reserve-btn');
    if (cancelReserveBtn) {
      const aracId = cancelReserveBtn.getAttribute('data-arac-id');
      if (aracId) {
        map.closePopup();
        cancelVehicleReservation(aracId);
      }
    }
  });

  document.getElementById('confirm-rental-btn').addEventListener('click', confirmRentalModal);
  document.getElementById('confirm-end-rental-btn').addEventListener('click', confirmEndRental);
  document.getElementById('close-end-rental-btn').addEventListener('click', () => {
    $('#endRentalSuccessModal').modal('hide');
  });

  document.getElementById('toggle-zones-switch').addEventListener('change', (e) => {
    if (e.target.checked) {
      zoneLayer.addTo(map);
    } else {
      map.removeLayer(zoneLayer);
    }
  });

  const heatmapSwitch = document.getElementById('toggle-heatmap-switch');
  if (heatmapSwitch) {
    heatmapSwitch.addEventListener('change', async (e) => {
      if (e.target.checked) {
        await loadHeatmap();
        heatmapLayer.addTo(map);
      } else {
        map.removeLayer(heatmapLayer);
      }
    });
  }

  const exportCsvBtn = document.getElementById('export-csv-btn');
  if (exportCsvBtn) {
    exportCsvBtn.addEventListener('click', () => exportAnalyticsReport('csv'));
  }
  const exportJsonBtn = document.getElementById('export-json-btn');
  if (exportJsonBtn) {
    exportJsonBtn.addEventListener('click', () => exportAnalyticsReport('json'));
  }

  // Sanal Cüzdan
  document.getElementById('open-wallet-btn').addEventListener('click', () => {
    loadWalletData();
    $('#walletModal').modal('show');
  });

  document.querySelectorAll('.wallet-quick-topup').forEach((btn) => {
    btn.addEventListener('click', () => {
      const amount = Number(btn.getAttribute('data-amount'));
      topUpWallet(amount);
    });
  });

  document.getElementById('wallet-topup-btn').addEventListener('click', () => {
    const amount = Number(document.getElementById('wallet-custom-amount').value);
    topUpWallet(amount);
  });

  // Admin Filo Operasyonları
  document.getElementById('open-add-vehicle-btn').addEventListener('click', () => {
    clearBoxError('add-vehicle-error');
    document.getElementById('new-vehicle-model').value = '';
    if (selectedDropoffCoords) {
      document.getElementById('new-vehicle-lat').value = selectedDropoffCoords.lat.toFixed(5);
      document.getElementById('new-vehicle-lon').value = selectedDropoffCoords.lon.toFixed(5);
    }
    $('#addVehicleModal').modal('show');
  });

  document.getElementById('submit-add-vehicle-btn').addEventListener('click', submitAddVehicle);

  // Admin sekme geçişi ve servis talebi modalı
  document.querySelectorAll('.dk-admin-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-admin-tab');
      document.querySelectorAll('.dk-admin-tab').forEach((t) =>
        t.classList.toggle('is-active', t === tab)
      );
      ['fleet', 'service', 'zones', 'ops', 'analytics'].forEach((name) => {
        const panel = document.getElementById(`admin-tab-${name}`);
        if (panel) panel.classList.toggle('d-none', name !== target);
      });
    });
  });

  document.getElementById('open-service-ticket-btn').addEventListener('click', () =>
    openServiceTicketModal()
  );
  document.getElementById('submit-service-ticket-btn').addEventListener('click', submitServiceTicket);

  const startZoneDrawBtn = document.getElementById('start-zone-draw-btn');
  if (startZoneDrawBtn) startZoneDrawBtn.addEventListener('click', startZoneDrawing);
  const adminDrawShortcut = document.getElementById('admin-draw-zone-shortcut');
  if (adminDrawShortcut) adminDrawShortcut.addEventListener('click', startZoneDrawing);
  const undoZoneBtn = document.getElementById('zone-draw-undo-btn');
  if (undoZoneBtn) undoZoneBtn.addEventListener('click', undoZoneDrawPoint);
  const finishZoneBtn = document.getElementById('zone-draw-finish-btn');
  if (finishZoneBtn) finishZoneBtn.addEventListener('click', openZoneEditorModal);
  const cancelZoneBtn = document.getElementById('zone-draw-cancel-btn');
  if (cancelZoneBtn) cancelZoneBtn.addEventListener('click', cancelZoneDrawing);
  const submitZoneBtn = document.getElementById('submit-zone-editor-btn');
  if (submitZoneBtn) submitZoneBtn.addEventListener('click', submitZoneEditor);

  const demoToggle = document.getElementById('demo-traffic-toggle');
  if (demoToggle) {
    demoToggle.addEventListener('change', (e) => {
      toggleDemoTraffic(e.target.checked);
    });
  }
}

// ============================================================================
// 10. Canlı SSE Akışı ve Başlatma
// ============================================================================

function setLiveBadge(connected) {
  const badge = document.getElementById('live-status-badge');
  if (!badge) return;
  badge.className = connected ? 'dk-live-pill is-connected' : 'dk-live-pill';
  badge.innerHTML = connected
    ? '<span class="dk-live-dot"></span> Canlı Akış'
    : '<span class="dk-live-dot"></span> Bağlanıyor';
}

function initRealtimeStream() {
  if (typeof EventSource === 'undefined') return;
  const source = new EventSource(`${API_URL}/stream`);

  source.addEventListener('connected', () => setLiveBadge(true));
  source.addEventListener('open', () => setLiveBadge(true));
  source.addEventListener('error', () => setLiveBadge(false));

  source.addEventListener('vehicle:updated', (event) => {
    try {
      const vehicle = JSON.parse(event.data);
      upsertVehicleMarker(vehicle);
    } catch (err) {
      console.error('SSE vehicle:updated parse hatası:', err);
    }
  });

  source.addEventListener('ops:event', (event) => {
    try {
      const entry = JSON.parse(event.data);
      prependOpsEvent(entry);
    } catch (err) {
      console.error('SSE ops:event parse hatası:', err);
    }
  });

  source.addEventListener('simulation:status', (event) => {
    try {
      const status = JSON.parse(event.data);
      renderSimulationStatus(Boolean(status.active), status.intervalMs);
    } catch (err) {
      console.error('SSE simulation:status parse hatası:', err);
    }
  });

  source.addEventListener('zones:updated', () => {
    loadGeofenceZones();
    loadAdminPanel();
  });

  const handleFleetRefresh = () => {
    loadVehicleMarkers();
    loadDashboardData();
    loadWalletData();
    loadAdminPanel();
  };

  source.addEventListener('rental:started', handleFleetRefresh);
  source.addEventListener('rental:ended', handleFleetRefresh);
  source.addEventListener('fleet:updated', handleFleetRefresh);
}

async function bootstrap() {
  initDarkMode();
  initEventListeners();
  await restoreSession();
  await Promise.all([
    loadGeofenceZones(),
    loadVehicleMarkers(),
    loadDashboardData(),
    loadWalletData(),
    loadAdminPanel(),
  ]);
  initRealtimeStream();

  setInterval(loadDashboardData, 30000);
}

bootstrap();
