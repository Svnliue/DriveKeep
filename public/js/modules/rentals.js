import { state, cleanModelName, clearBoxError, showBoxError } from './state.js';
import { apiFetch } from './api.js';
import { openAuthModal } from './auth.js';
import { focusVehicleOnMap, showVehicleRoute } from './map.js';
import { showToast } from './toast.js';

export function openRentalModal(aracId) {
  if (!state.currentUser) {
    openAuthModal('login');
    return;
  }

  clearBoxError('rental-form-error');
  document.getElementById('modal-arac-id').textContent = `#${aracId}`;
  document.getElementById('modal-arac-id').dataset.rawId = aracId;
  document.getElementById('modal-auth-user').textContent =
    `${state.currentUser.adSoyad} (${state.currentUser.eposta})`;
  document.getElementById('modal-mode').value = 'Standart';
  $('#rentalModal').modal('show');
}

export async function confirmRentalModal(onChanged) {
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
    document.getElementById('success-user-name').textContent = state.currentUser.adSoyad;
    document.getElementById('success-user-email').textContent = state.currentUser.eposta;
    document.getElementById('success-user-phone').textContent = state.currentUser.telefon || '-';
    document.getElementById('success-start-time').textContent = new Date().toLocaleTimeString('tr-TR');

    $('#successModal').modal('show');
    if (onChanged) await onChanged();
  } catch (err) {
    console.error('Kiralama başlatma hatası:', err);
    showBoxError('rental-form-error', 'Sunucuya bağlanılamadı. Lütfen tekrar deneyin.');
  } finally {
    submitBtn.disabled = false;
  }
}

export function openEndRentalModal(kiralamaId, aracId, sureDakika) {
  clearBoxError('end-rental-error');
  state.pendingRentalData = { kiralamaId, aracId };
  document.getElementById('confirm-kiralama-id').textContent = `#${kiralamaId}`;
  document.getElementById('confirm-sure-dakika').textContent = `${sureDakika} dk`;
  const parkEl = document.getElementById('confirm-park-coords');
  if (state.selectedDropoffCoords) {
    parkEl.textContent = `Seçilen park noktası: ${state.selectedDropoffCoords.lat.toFixed(5)}, ${state.selectedDropoffCoords.lon.toFixed(5)} (Geofence doğrulaması yapılacak)`;
  } else {
    parkEl.textContent = 'Park noktası seçilmedi — aracın mevcut konumu korunacak.';
  }
  $('#confirmEndRentalModal').modal('show');
}

export async function confirmEndRental(onChanged) {
  if (!state.pendingRentalData) return;
  clearBoxError('end-rental-error');

  const { kiralamaId, aracId } = state.pendingRentalData;
  const confirmBtn = document.getElementById('confirm-end-rental-btn');
  confirmBtn.disabled = true;

  const payload = {
    kiralamaId: Number(kiralamaId),
    aracId: Number(aracId),
  };
  if (state.selectedDropoffCoords) {
    payload.lat = state.selectedDropoffCoords.lat;
    payload.lon = state.selectedDropoffCoords.lon;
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

    state.pendingRentalData = null;
    if (onChanged) await onChanged();
  } catch (err) {
    console.error('Kiralama bitirme hatası:', err);
    showBoxError('end-rental-error', 'Kiralama bitirilirken sunucu hatası oluştu.');
  } finally {
    confirmBtn.disabled = false;
  }
}

export async function reserveVehicle(aracId, onChanged) {
  if (!state.currentUser) {
    openAuthModal('login');
    return;
  }
  try {
    const res = await apiFetch(`/araclar/${aracId}/rezerve`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.message || 'Araç rezerve edilemedi.', 'warning');
      return;
    }
    showToast(data.message || 'Araç 10 dakika boyunca sizin için ayrıldı.', 'success');
    if (onChanged) await onChanged();
  } catch {
    showToast('Sunucuya bağlanılamadı.', 'danger');
  }
}

export async function cancelVehicleReservation(aracId, onChanged) {
  if (!state.currentUser) return;
  try {
    const res = await apiFetch(`/araclar/${aracId}/rezerve`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.message || 'Rezervasyon iptal edilemedi.', 'warning');
      return;
    }
    showToast(data.message || 'Rezervasyon iptal edildi.', 'info');
    if (onChanged) await onChanged();
  } catch {
    showToast('Sunucuya bağlanılamadı.', 'danger');
  }
}

export async function loadDashboardData() {
  try {
    const lowBatteryVehicles = await apiFetch('/bakim/dusuk-batarya')
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []);

    let activeRentals = [];
    let completedRentals = [];

    if (state.currentUser) {
      [activeRentals, completedRentals] = await Promise.all([
        apiFetch('/kiralamalar/aktif').then((r) => (r.ok ? r.json() : [])).catch(() => []),
        apiFetch('/kiralamalar/gecmis').then((r) => (r.ok ? r.json() : [])).catch(() => []),
      ]);
    }

    // 1. Kiralama Geçmişi
    document.getElementById('completed-rentals-count').textContent = completedRentals.length;
    const completedContainer = document.getElementById('completed-rental-list-container');
    completedContainer.textContent = '';

    if (!state.currentUser) {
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

    if (!state.currentUser) {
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

    // 3. Düşük Batarya Araçları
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
