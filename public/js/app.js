/* global L, $ */

const API_URL = '/api';
const AMASYA_LAT = 40.65;
const AMASYA_LON = 35.84;
const TOKEN_STORAGE_KEY = 'drivekeep_token';

let currentUser = null;
let authMode = 'login';
let pendingRentalData = null;
let selectedDropoffCoords = null;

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
  el.textContent = message;
  el.classList.remove('d-none');
}

function clearBoxError(elementId) {
  const el = document.getElementById(elementId);
  el.textContent = '';
  el.classList.add('d-none');
}

// ============================================================================
// 1. Dark Mode
// ============================================================================

function initDarkMode() {
  if (localStorage.getItem('darkMode') === 'true') {
    document.body.classList.add('dark-mode');
  }

  document.getElementById('dark-mode-toggle').addEventListener('click', () => {
    document.body.classList.toggle('dark-mode');
    localStorage.setItem('darkMode', String(document.body.classList.contains('dark-mode')));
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
    roleBadge.textContent = currentUser.rol === 'admin' ? 'ADMIN' : 'KULLANICI';
    roleBadge.className =
      currentUser.rol === 'admin' ? 'badge badge-warning px-2 py-1' : 'badge badge-info px-2 py-1';
    document.getElementById('header-user-name').textContent = currentUser.adSoyad;

    if (currentUser.bakiye !== undefined && currentUser.bakiye !== null) {
      document.getElementById('header-wallet-balance').textContent = `${Number(currentUser.bakiye).toFixed(2)} TL`;
    }

    if (adminPanel) {
      adminPanel.classList.toggle('d-none', currentUser.rol !== 'admin');
    }
  } else {
    userControls.classList.remove('d-flex');
    userControls.classList.add('d-none');
    guestControls.classList.remove('d-none');
    guestControls.classList.add('d-flex');
    if (adminPanel) {
      adminPanel.classList.add('d-none');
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
// 3. Harita Başlatma (Amasya)
// ============================================================================

const bounds = L.latLngBounds(L.latLng(40.5, 35.7), L.latLng(40.8, 36.0));
const map = L.map('mapid', {
  maxBounds: bounds,
  minZoom: 10,
  maxZoom: 19,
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
const markerLayer = L.layerGroup().addTo(map);
const nearestVehicleGroup = L.layerGroup().addTo(map);
const locationMarkerGroup = L.layerGroup().addTo(map);

function getZoneStyle(zoneType) {
  if (zoneType === 'hizmet_alani') {
    return { color: '#28a745', weight: 2, dashArray: '6, 6', fillColor: '#28a745', fillOpacity: 0.05 };
  }
  if (zoneType === 'yasak_park') {
    return { color: '#dc3545', weight: 2, fillColor: '#dc3545', fillOpacity: 0.25 };
  }
  if (zoneType === 'dusuk_hiz') {
    return { color: '#e0a800', weight: 2, fillColor: '#ffc107', fillOpacity: 0.22 };
  }
  return { color: '#007bff', weight: 1, fillOpacity: 0.1 };
}

async function loadGeofenceZones() {
  zoneLayer.clearLayers();
  try {
    const res = await apiFetch('/bolgeler');
    if (!res.ok) return;
    const zones = await res.json();

    zones.forEach((zone) => {
      if (!zone.geojson) return;
      const layer = L.geoJSON(zone.geojson, {
        style: () => getZoneStyle(zone.bolge_tipi),
      });
      const speedText = zone.max_hiz_kmh ? ` (Maks. ${escapeHtml(zone.max_hiz_kmh)} km/s)` : '';
      layer.bindTooltip(`${escapeHtml(zone.bolge_adi)}${speedText}`, { sticky: true });
      layer.addTo(zoneLayer);
    });
  } catch (err) {
    console.error('Geofence bölgeleri yüklenemedi:', err);
  }
}

function createVehicleIcon(vehicle) {
  const isRented = vehicle.durum === 'kiralandi';
  const isInMaintenance = vehicle.durum === 'bakim';
  const isLowBattery =
    vehicle.tur_adi === 'Scooter' &&
    vehicle.batarya_seviyesi !== null &&
    Number(vehicle.batarya_seviyesi) <= 20;

  let color;
  let iconContent;
  let opacity = 1.0;

  if (isInMaintenance) {
    color = '#343a40';
    iconContent = '🔧';
    opacity = 0.85;
  } else if (isRented) {
    color = '#6c757d';
    iconContent = vehicle.tur_adi === 'Scooter' ? '🛴' : '🚲';
    opacity = 0.65;
  } else {
    color = isLowBattery
      ? '#ffc107'
      : vehicle.tur_adi === 'Scooter'
        ? '#007bff'
        : '#28a745';
    iconContent = vehicle.tur_adi === 'Scooter' ? '🛴' : '🚲';
  }

  return L.divIcon({
    className: 'custom-vehicle-icon',
    html: `<div class="vehicle-marker-badge" style="background-color: ${color}; opacity: ${opacity};">${iconContent}</div>`,
    iconSize: [40, 40],
    popupAnchor: [0, -20],
  });
}

function buildBatteryHtml(vehicle) {
  if (vehicle.tur_adi !== 'Scooter') return '';
  if (vehicle.batarya_seviyesi === null || vehicle.batarya_seviyesi === undefined) {
    return '<div class="mt-1">Pil Durumu: Bilinmiyor</div>';
  }

  const level = Number(vehicle.batarya_seviyesi);
  let iconClass = 'fa-battery-full';
  let colorClass = 'text-success';

  if (level <= 10) {
    iconClass = 'fa-battery-empty';
    colorClass = 'text-danger';
  } else if (level <= 30) {
    iconClass = 'fa-battery-quarter';
    colorClass = 'text-danger';
  } else if (level <= 50) {
    iconClass = 'fa-battery-half';
    colorClass = 'text-warning';
  } else if (level <= 80) {
    iconClass = 'fa-battery-three-quarters';
    colorClass = 'text-success';
  }

  return `<div class="mt-1 font-weight-bold"><i class="fas ${iconClass} fa-lg ${colorClass} mr-1"></i>${escapeHtml(level)}%</div>`;
}

// ============================================================================
// 4. Araç İşaretçilerini Yükleme
// ============================================================================

const vehicleMarkersById = new Map();

function upsertVehicleMarker(vehicle) {
  const icon = createVehicleIcon(vehicle);
  const isRented = vehicle.durum === 'kiralandi';
  const isInMaintenance = vehicle.durum === 'bakim';
  const isLowBattery =
    vehicle.tur_adi === 'Scooter' &&
    vehicle.batarya_seviyesi !== null &&
    Number(vehicle.batarya_seviyesi) <= 20;

  const safeModel = escapeHtml(cleanModelName(vehicle.model));
  const safeId = escapeHtml(vehicle.arac_id);
  const safeType = escapeHtml(vehicle.tur_adi);
  const baseInfo = `<b>${safeModel} (ID: ${safeId})</b><br>Tür: ${safeType}${buildBatteryHtml(vehicle)}`;

  let marker = vehicleMarkersById.get(Number(vehicle.arac_id));
  if (marker) {
    marker.setLatLng([vehicle.enlem, vehicle.boylam]);
    marker.setIcon(icon);
    marker.unbindTooltip();
    marker.unbindPopup();
  } else {
    marker = L.marker([vehicle.enlem, vehicle.boylam], { icon });
    marker.addTo(markerLayer);
    vehicleMarkersById.set(Number(vehicle.arac_id), marker);
  }

  if (!isRented && !isInMaintenance && !isLowBattery) {
    const popupHtml = `${baseInfo}<button type="button" class="btn btn-sm btn-danger mt-2 rent-vehicle-btn" data-arac-id="${safeId}">Kirala</button>`;
    marker.bindPopup(popupHtml);
  } else if (isInMaintenance) {
    marker.bindTooltip(`Bakımda (ID: ${safeId})`, { direction: 'auto' });
    marker.bindPopup(`${baseInfo}<div class="text-dark font-weight-bold mt-1">BAKIMDA. Kiralanamaz.</div>`);
  } else if (isRented) {
    marker.bindTooltip(`Kirada: ${safeModel} (${safeType}) (ID: ${safeId})`, { direction: 'auto' });
    marker.bindPopup(`${baseInfo}<div class="text-secondary font-weight-bold mt-1">Şu anda kirada.</div>`);
  } else {
    marker.bindPopup(`${baseInfo}<div class="text-warning font-weight-bold mt-1">BATARYA DÜŞÜK! Kiralanamaz.</div>`);
  }
}

async function loadVehicleMarkers() {
  markerLayer.clearLayers();
  vehicleMarkersById.clear();
  try {
    const response = await apiFetch('/araclar/konum');
    if (!response.ok) throw new Error(`API Hatası: ${response.status}`);

    const vehicles = await response.json();
    vehicles.forEach(upsertVehicleMarker);
  } catch (error) {
    console.error('Marker yüklenirken hata:', error);
  }
}

// ============================================================================
// 5. Harita Tıklama: En Yakın Müsait Araçları Bulma
// ============================================================================

map.on('click', async (e) => {
  nearestVehicleGroup.clearLayers();
  locationMarkerGroup.clearLayers();

  const { lat, lng: lon } = e.latlng;
  selectedDropoffCoords = { lat, lon };

  L.marker([lat, lon], {
    icon: L.divIcon({
      className: 'custom-flag-icon',
      html: '<div style="font-size: 28px; line-height: 1; text-shadow: 1px 1px 2px rgba(0,0,0,0.5);">🚩</div>',
      iconSize: [30, 30],
      iconAnchor: [6, 28],
    }),
  }).addTo(locationMarkerGroup);

  const closestBox = document.getElementById('closest-vehicles');
  closestBox.textContent = 'En yakın araçlar ve bölge durumu kontrol ediliyor...';

  try {
    const [nearestRes, zoneRes] = await Promise.all([
      apiFetch(`/araclar/yakin?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),
      apiFetch(`/bolgeler/kontrol?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),
    ]);

    if (!nearestRes.ok) throw new Error(`API Hatası: ${nearestRes.status}`);
    const closestVehicles = await nearestRes.json();
    const zoneInfo = zoneRes.ok ? await zoneRes.json() : null;

    closestBox.textContent = '';

    if (zoneInfo) {
      const zoneLine = document.createElement('div');
      zoneLine.className = 'mb-2';
      const statusBadge = document.createElement('span');
      if (!zoneInfo.canPark) {
        statusBadge.className = 'badge badge-danger p-2';
        statusBadge.textContent = zoneInfo.reason || 'Parka uygun değil';
      } else if (zoneInfo.inLowSpeedZone) {
        statusBadge.className = 'badge badge-warning p-2';
        statusBadge.textContent = `Parka uygun · Düşük Hız Bölgesi (Maks. ${zoneInfo.maxSpeedKmh} km/s)`;
      } else {
        statusBadge.className = 'badge badge-success p-2';
        statusBadge.textContent = 'Hizmet alanı içi · Parka uygun';
      }
      zoneLine.appendChild(statusBadge);
      closestBox.appendChild(zoneLine);
    }

    if (!Array.isArray(closestVehicles) || closestVehicles.length === 0) {
      const empty = document.createElement('div');
      empty.textContent = 'Yakında kiralanabilir müsait araç bulunamadı.';
      closestBox.appendChild(empty);
      return;
    }

    const heading = document.createElement('strong');
    heading.textContent = 'Seçilen Konuma En Yakın Müsait Araçlar:';
    closestBox.appendChild(heading);
    closestBox.appendChild(document.createElement('br'));

    closestVehicles.forEach((v, index) => {
      L.circle([v.enlem, v.boylam], { radius: 150, color: '#007bff', fillOpacity: 0.18 }).addTo(
        nearestVehicleGroup
      );

      const badge = document.createElement('span');
      badge.className = 'badge badge-success mr-2 mt-1 p-2';
      badge.textContent = `${index + 1}. ${cleanModelName(v.model)} (ID: ${v.arac_id}) — ${v.mesafe_metre} m`;
      closestBox.appendChild(badge);
    });
  } catch (error) {
    console.error('Yakın araç sorgu hatası:', error);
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
  document.getElementById('modal-arac-id').textContent = aracId;
  document.getElementById('modal-auth-user').textContent = `${currentUser.adSoyad} (${currentUser.eposta})`;
  document.getElementById('modal-mode').value = 'Standart';
  $('#rentalModal').modal('show');
}

async function confirmRentalModal() {
  clearBoxError('rental-form-error');

  const aracId = Number.parseInt(document.getElementById('modal-arac-id').textContent, 10);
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

    document.getElementById('success-kiralama-id').textContent = data.kiralamaId ?? '-';
    document.getElementById('success-arac-id').textContent = data.aracId ?? aracId;
    document.getElementById('success-drive-mode').textContent = data.surusModu ?? surusModu;
    document.getElementById('success-user-name').textContent = currentUser.adSoyad;
    document.getElementById('success-user-email').textContent = currentUser.eposta;
    document.getElementById('success-user-phone').textContent = currentUser.telefon || '-';
    document.getElementById('success-start-time').textContent = new Date().toLocaleString('tr-TR');

    $('#successModal').modal('show');
    await Promise.all([loadDashboardData(), loadVehicleMarkers()]);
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
  document.getElementById('confirm-kiralama-id').textContent = kiralamaId;
  document.getElementById('confirm-sure-dakika').textContent = `${sureDakika} dakika`;
  const parkEl = document.getElementById('confirm-park-coords');
  if (selectedDropoffCoords) {
    parkEl.textContent = `Seçilen park noktası: ${selectedDropoffCoords.lat.toFixed(5)}, ${selectedDropoffCoords.lon.toFixed(5)} (Geofence kontrolü yapılacak)`;
  } else {
    parkEl.textContent = 'Park konumu seçilmedi — aracın mevcut konumu korunacak (haritadan nokta seçerek park testi yapabilirsiniz).';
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
    document.getElementById('end-kiralama-id').textContent = data.kiralamaId;
    document.getElementById('end-sure-dakika').textContent = `${data.sureDakika} dakika`;
    document.getElementById('end-toplam-ucret').textContent = data.toplamUcret || '-';
    $('#endRentalSuccessModal').modal('show');

    pendingRentalData = null;
    await Promise.all([loadDashboardData(), loadVehicleMarkers()]);
  } catch (err) {
    console.error('Kiralama bitirme hatası:', err);
    showBoxError('end-rental-error', 'Kiralama bitirilirken sunucu hatası oluştu.');
  } finally {
    confirmBtn.disabled = false;
  }
}

// ============================================================================
// 7. Dashboard Verilerini Yükleme
// ============================================================================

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
      msg.className = 'p-2 text-muted small';
      msg.textContent = 'Kiralama geçmişinizi görmek için giriş yapın.';
      completedContainer.appendChild(msg);
    } else if (completedRentals.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'list-group list-group-flush mt-2';

      completedRentals.slice(0, 8).forEach((rental) => {
        const li = document.createElement('li');
        li.className = 'list-group-item d-flex justify-content-between align-items-center p-2';

        const left = document.createElement('div');
        const idStrong = document.createElement('strong');
        idStrong.textContent = `ID ${rental.arac_id}: `;
        left.appendChild(idStrong);
        left.appendChild(document.createTextNode(cleanModelName(rental.kiralanan_arac)));

        const right = document.createElement('span');
        right.className = 'text-muted small';
        right.textContent = `${rental.kiralayan_kullanici} · ${rental.tahmini_fiyat || '-'}`;

        li.appendChild(left);
        li.appendChild(right);
        ul.appendChild(li);
      });

      completedContainer.appendChild(ul);
    } else {
      const emptyMsg = document.createElement('div');
      emptyMsg.className = 'p-2 text-muted small';
      emptyMsg.textContent = 'Henüz tamamlanan sürüş yok.';
      completedContainer.appendChild(emptyMsg);
    }

    // 2. Aktif Kiralamalar Tablosu
    const tbody = document.querySelector('#active-rentals-table tbody');
    tbody.textContent = '';

    if (!currentUser) {
      const row = tbody.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 7;
      cell.className = 'text-center text-muted py-3';
      cell.textContent = 'Aktif kiralamalarınızı görmek ve araç kiralamak için giriş yapın.';
    } else if (activeRentals.length === 0) {
      const row = tbody.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 7;
      cell.className = 'text-center text-muted py-3';
      cell.textContent = 'Şu anda aktif kiralama bulunmuyor.';
    } else {
      activeRentals.forEach((rental) => {
        const row = tbody.insertRow();
        row.insertCell().textContent = rental.arac_id;
        row.insertCell().textContent = cleanModelName(rental.kiralanan_arac);
        row.insertCell().textContent = rental.kiralayan_kullanici;
        row.insertCell().textContent = rental.surus_modu || 'Standart';
        row.insertCell().textContent = `${rental.sure_dakika || 1} dk`;
        row.insertCell().textContent = rental.tahmini_fiyat || '0.00 TL';

        const actionCell = row.insertCell();
        const endButton = document.createElement('button');
        endButton.type = 'button';
        endButton.className = 'btn btn-sm btn-danger';
        endButton.textContent = 'Bitir';
        endButton.addEventListener('click', () =>
          openEndRentalModal(rental.kiralama_id, rental.arac_id, rental.sure_dakika || 1)
        );
        actionCell.appendChild(endButton);
      });
    }

    // 3. Düşük Batarya Araçları
    document.getElementById('low-battery-count').textContent = lowBatteryVehicles.length;
    const lowBatteryContainer = document.getElementById('low-battery-list-container');
    lowBatteryContainer.textContent = '';

    if (lowBatteryVehicles.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'list-group list-group-flush mt-2';

      lowBatteryVehicles.forEach((vehicle) => {
        const li = document.createElement('li');
        li.className = 'list-group-item d-flex justify-content-between align-items-center p-2';

        const left = document.createElement('div');
        const idStrong = document.createElement('strong');
        idStrong.textContent = `ID ${vehicle.arac_id}: `;
        left.appendChild(idStrong);
        left.appendChild(document.createTextNode(cleanModelName(vehicle.model)));

        const badge = document.createElement('span');
        badge.className = 'badge badge-danger badge-pill';
        badge.textContent = `${Math.round(Number(vehicle.batarya_seviyesi))}%`;

        li.appendChild(left);
        li.appendChild(badge);
        ul.appendChild(li);
      });

      lowBatteryContainer.appendChild(ul);
    } else {
      const okMsg = document.createElement('div');
      okMsg.className = 'p-1 text-success small';
      okMsg.textContent = 'Tüm scooterlar yeterli şarj seviyesinde.';
      lowBatteryContainer.appendChild(okMsg);
    }
  } catch (error) {
    console.error('Dashboard veri yükleme hatası:', error);
  }
}

// ============================================================================
// 8. Event Dinleyicileri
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

  // Telefon maskeleme (kayıt ekranı)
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

  // Leaflet popup "Kirala" delegation
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.rent-vehicle-btn');
    if (btn) {
      const aracId = btn.getAttribute('data-arac-id');
      if (aracId) {
        map.closePopup();
        openRentalModal(aracId);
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
}

// ============================================================================
// 9. Sanal Cüzdan & Admin Filo Yönetimi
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
      empty.className = 'text-muted small';
      empty.textContent = 'Henüz cüzdan hareketi bulunmuyor.';
      listEl.appendChild(empty);
      return;
    }

    const ul = document.createElement('ul');
    ul.className = 'list-group list-group-flush';

    data.islemler.forEach((tx) => {
      const li = document.createElement('li');
      li.className = 'list-group-item d-flex justify-content-between align-items-center p-2';

      const left = document.createElement('div');
      left.className = 'small';
      left.textContent = tx.aciklama || tx.islem_tipi;

      const right = document.createElement('span');
      const isCredit = tx.islem_tipi === 'yukleme' || tx.islem_tipi === 'iade';
      right.className = isCredit ? 'badge badge-success' : 'badge badge-danger';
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

async function loadAdminPanel() {
  if (!currentUser || currentUser.rol !== 'admin') return;

  try {
    const [summaryRes, vehiclesRes] = await Promise.all([
      apiFetch('/admin/ozet'),
      apiFetch('/araclar/konum'),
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
        row.insertCell().textContent = v.arac_id;
        row.insertCell().textContent = cleanModelName(v.model);
        row.insertCell().textContent = v.tur_adi;
        row.insertCell().textContent = v.durum;
        row.insertCell().textContent =
          v.batarya_seviyesi !== null && v.batarya_seviyesi !== undefined
            ? `${Math.round(Number(v.batarya_seviyesi))}%`
            : '-';

        const actionCell = row.insertCell();
        actionCell.className = 'd-flex';
        actionCell.style.gap = '6px';

        if (v.tur_adi === 'Scooter') {
          const chargeBtn = document.createElement('button');
          chargeBtn.type = 'button';
          chargeBtn.className = 'btn btn-outline-success btn-sm';
          chargeBtn.textContent = 'Şarj %100';
          chargeBtn.addEventListener('click', () => adminChargeVehicle(v.arac_id));
          actionCell.appendChild(chargeBtn);
        }

        if (v.durum !== 'kiralandi') {
          const targetStatus = v.durum === 'bakim' ? 'bos' : 'bakim';
          const statusBtn = document.createElement('button');
          statusBtn.type = 'button';
          statusBtn.className = targetStatus === 'bakim' ? 'btn btn-outline-warning btn-sm' : 'btn btn-outline-primary btn-sm';
          statusBtn.textContent = targetStatus === 'bakim' ? 'Bakıma Al' : 'Servise Al';
          statusBtn.addEventListener('click', () => adminSetVehicleStatus(v.arac_id, targetStatus));
          actionCell.appendChild(statusBtn);
        }
      });
    }
  } catch (err) {
    console.error('Admin panel yüklenemedi:', err);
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
// 10. Canlı SSE Akışı ve Başlatma
// ============================================================================

function setLiveBadge(connected) {
  const badge = document.getElementById('live-status-badge');
  if (!badge) return;
  badge.className = connected ? 'badge badge-success px-2 py-1' : 'badge badge-secondary px-2 py-1';
  badge.innerHTML = connected
    ? '<span class="live-dot live-dot-connected mr-1"></span>Canlı Akış'
    : '<span class="live-dot mr-1"></span>Yeniden Bağlanıyor...';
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

  // Fallback periodic refresh for active rental minute/price updates
  setInterval(loadDashboardData, 30000);
}

bootstrap();
