/* global L, $ */

const API_URL = '/api';
const AMASYA_LAT = 40.65;
const AMASYA_LON = 35.84;

let pendingRentalData = null;

// HTML escaping helper to prevent XSS in Leaflet popups and dynamic strings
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

function showFormError(message) {
  const el = document.getElementById('rental-form-error');
  el.textContent = message;
  el.classList.remove('d-none');
}

function clearFormError() {
  const el = document.getElementById('rental-form-error');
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
// 2. Harita Başlatma (Amasya)
// ============================================================================

const bounds = L.latLngBounds(L.latLng(40.5, 35.7), L.latLng(40.8, 36.0));
const map = L.map('mapid', {
  maxBounds: bounds,
  minZoom: 10,
  maxZoom: 19,
}).setView([AMASYA_LAT, AMASYA_LON], 14);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; OpenStreetMap katkıda bulunanları',
}).addTo(map);

const markerLayer = L.layerGroup().addTo(map);
const nearestVehicleGroup = L.layerGroup().addTo(map);
const locationMarkerGroup = L.layerGroup().addTo(map);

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
// 3. Araç İşaretçilerini Yükleme
// ============================================================================

async function loadVehicleMarkers() {
  markerLayer.clearLayers();
  try {
    const response = await fetch(`${API_URL}/araclar/konum`);
    if (!response.ok) throw new Error(`API Hatası: ${response.status}`);

    const vehicles = await response.json();

    vehicles.forEach((vehicle) => {
      const icon = createVehicleIcon(vehicle);
      const isRented = vehicle.durum === 'kiralandi';
      const isInMaintenance = vehicle.durum === 'bakim';
      const isLowBattery =
        vehicle.tur_adi === 'Scooter' &&
        vehicle.batarya_seviyesi !== null &&
        Number(vehicle.batarya_seviyesi) <= 20;

      const marker = L.marker([vehicle.enlem, vehicle.boylam], { icon });
      const safeModel = escapeHtml(cleanModelName(vehicle.model));
      const safeId = escapeHtml(vehicle.arac_id);
      const safeType = escapeHtml(vehicle.tur_adi);
      const baseInfo = `<b>${safeModel} (ID: ${safeId})</b><br>Tür: ${safeType}${buildBatteryHtml(vehicle)}`;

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

      marker.addTo(markerLayer);
    });
  } catch (error) {
    console.error('Marker yüklenirken hata:', error);
  }
}

// ============================================================================
// 4. Harita Tıklama: En Yakın Müsait Araçları Bulma
// ============================================================================

map.on('click', async (e) => {
  nearestVehicleGroup.clearLayers();
  locationMarkerGroup.clearLayers();

  const { lat, lng: lon } = e.latlng;

  L.marker([lat, lon], {
    icon: L.divIcon({
      className: 'custom-flag-icon',
      html: '<div style="font-size: 28px; line-height: 1; text-shadow: 1px 1px 2px rgba(0,0,0,0.5);">🚩</div>',
      iconSize: [30, 30],
      iconAnchor: [6, 28],
    }),
  }).addTo(locationMarkerGroup);

  const closestBox = document.getElementById('closest-vehicles');
  closestBox.textContent = 'En yakın araçlar yükleniyor...';

  try {
    const response = await fetch(
      `${API_URL}/araclar/yakin?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`
    );
    if (!response.ok) throw new Error(`API Hatası: ${response.status}`);

    const closestVehicles = await response.json();
    closestBox.textContent = '';

    if (!Array.isArray(closestVehicles) || closestVehicles.length === 0) {
      closestBox.textContent = 'Yakında kiralanabilir müsait araç bulunamadı.';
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
// 5. Kiralama Başlatma & Bitirme Modalları
// ============================================================================

function openRentalModal(aracId) {
  clearFormError();
  document.getElementById('modal-arac-id').textContent = aracId;
  document.getElementById('modal-user-name').value = '';
  document.getElementById('modal-user-email').value = '';
  document.getElementById('modal-user-phone').value = '';
  document.getElementById('modal-mode').value = 'Standart';
  document.getElementById('email-quick-list').innerHTML = '';
  $('#rentalModal').modal('show');
}

async function confirmRentalModal() {
  clearFormError();

  const aracId = Number.parseInt(document.getElementById('modal-arac-id').textContent, 10);
  const userName = document.getElementById('modal-user-name').value.trim();
  const userEmailInput = document.getElementById('modal-user-email').value.trim();
  const userPhoneRaw = document.getElementById('modal-user-phone').value.replace(/\D/g, '');
  const surusModu = document.getElementById('modal-mode').value;

  if (userName.length < 2) {
    showFormError('Lütfen ad soyad bilginizi giriniz.');
    return;
  }

  let finalEmail = userEmailInput;
  if (!finalEmail) {
    showFormError('Lütfen e-posta adresinizi giriniz.');
    return;
  }
  if (!finalEmail.includes('@')) {
    finalEmail += '@gmail.com';
  }

  if (userPhoneRaw.length !== 11 || !userPhoneRaw.startsWith('0')) {
    showFormError('Lütfen 11 haneli telefon numaranızı eksiksiz giriniz (05XXXXXXXXX).');
    return;
  }

  const submitBtn = document.getElementById('confirm-rental-btn');
  submitBtn.disabled = true;

  try {
    const res = await fetch(`${API_URL}/kiralamalar/baslat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aracId,
        userName,
        userEmail: finalEmail,
        userPhone: userPhoneRaw,
        surusModu,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      showFormError(data.message || `Sunucu hatası (${res.status})`);
      return;
    }

    $('#rentalModal').modal('hide');

    document.getElementById('success-kiralama-id').textContent = data.kiralamaId ?? '-';
    document.getElementById('success-arac-id').textContent = data.aracId ?? aracId;
    document.getElementById('success-drive-mode').textContent = data.surusModu ?? surusModu;
    document.getElementById('success-user-name').textContent = userName;
    document.getElementById('success-user-email').textContent = finalEmail;
    document.getElementById('success-user-phone').textContent = userPhoneRaw;
    document.getElementById('success-start-time').textContent = new Date().toLocaleString('tr-TR');

    $('#successModal').modal('show');
    await Promise.all([loadDashboardData(), loadVehicleMarkers()]);
  } catch (err) {
    console.error('Kiralama başlatma hatası:', err);
    showFormError('Sunucuya bağlanılamadı. Lütfen tekrar deneyin.');
  } finally {
    submitBtn.disabled = false;
  }
}

function openEndRentalModal(kiralamaId, aracId, sureDakika) {
  pendingRentalData = { kiralamaId, aracId };
  document.getElementById('confirm-kiralama-id').textContent = kiralamaId;
  document.getElementById('confirm-sure-dakika').textContent = `${sureDakika} dakika`;
  $('#confirmEndRentalModal').modal('show');
}

async function confirmEndRental() {
  if (!pendingRentalData) return;

  const { kiralamaId, aracId } = pendingRentalData;
  const confirmBtn = document.getElementById('confirm-end-rental-btn');
  confirmBtn.disabled = true;

  try {
    const res = await fetch(`${API_URL}/kiralamalar/bitir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kiralamaId: Number(kiralamaId),
        aracId: Number(aracId),
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.message || `Kiralama bitirilemedi (${res.status})`);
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
    alert('Kiralama bitirilirken sunucu hatası oluştu.');
  } finally {
    confirmBtn.disabled = false;
  }
}

// ============================================================================
// 6. Dashboard Verilerini Yükleme (DOM API ile XSS-güvenli)
// ============================================================================

async function loadDashboardData() {
  try {
    const [activeRentals, completedRentals, lowBatteryVehicles] = await Promise.all([
      fetch(`${API_URL}/kiralamalar/aktif`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
      fetch(`${API_URL}/kiralamalar/gecmis`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
      fetch(`${API_URL}/bakim/dusuk-batarya`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ]);

    // 1. Kiralama Geçmişi
    document.getElementById('completed-rentals-count').textContent = completedRentals.length;
    const completedContainer = document.getElementById('completed-rental-list-container');
    completedContainer.textContent = '';

    if (completedRentals.length > 0) {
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

    if (activeRentals.length === 0) {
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
// 7. Form Giriş Yardımcıları ve Event Dinleyicileri
// ============================================================================

function initFormListeners() {
  // Event delegation for Leaflet popup "Kirala" button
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

  // İsim formatlama
  document.getElementById('modal-user-name').addEventListener('input', (e) => {
    e.target.value = e.target.value
      .split(' ')
      .map((w) => (w ? w.charAt(0).toLocaleUpperCase('tr-TR') + w.slice(1).toLocaleLowerCase('tr-TR') : w))
      .join(' ');
  });

  // E-posta boşluk engelleme + hızlı domain tamamlama
  const emailInput = document.getElementById('modal-user-email');
  const quickList = document.getElementById('email-quick-list');
  const domains = ['@gmail.com', '@hotmail.com', '@outlook.com', '@icloud.com'];

  emailInput.addEventListener('keydown', (e) => {
    if (e.key === ' ') e.preventDefault();
  });

  emailInput.addEventListener('input', () => {
    if (emailInput.value.includes(' ')) {
      emailInput.value = emailInput.value.replace(/\s/g, '');
    }

    const val = emailInput.value;
    quickList.textContent = '';

    if (val.length > 0 && !val.includes('@')) {
      domains.forEach((domain) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm btn-outline-primary rounded-pill';
        btn.textContent = domain;
        btn.addEventListener('mousedown', (event) => {
          event.preventDefault();
          emailInput.value = val + domain;
          quickList.textContent = '';
        });
        quickList.appendChild(btn);
      });
    }
  });

  emailInput.addEventListener('blur', () => {
    setTimeout(() => {
      quickList.textContent = '';
    }, 150);
  });

  // Telefon maskeleme: (0XXX) XXX-XX-XX
  document.getElementById('modal-user-phone').addEventListener('input', (e) => {
    let digits = e.target.value.replace(/\D/g, '');
    if (digits.length > 0 && digits[0] !== '0') {
      digits = '0' + digits;
    }
    digits = digits.substring(0, 11);

    let formatted = '';
    if (digits.length > 0) formatted += '(' + digits.substring(0, 4);
    if (digits.length >= 5) formatted += ') ' + digits.substring(4, 7);
    if (digits.length >= 8) formatted += '-' + digits.substring(7, 9);
    if (digits.length >= 10) formatted += '-' + digits.substring(9, 11);

    e.target.value = formatted;
  });
}

// ============================================================================
// 8. Uygulama Başlatma
// ============================================================================

initDarkMode();
initFormListeners();
loadVehicleMarkers();
loadDashboardData();

setInterval(loadVehicleMarkers, 60000);
setInterval(loadDashboardData, 30000);
