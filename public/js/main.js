import { AMASYA_LAT, AMASYA_LON, state, clearBoxError } from './modules/state.js';
import { setUnauthorizedHandler } from './modules/api.js';
import {
  initDarkMode,
  openAuthModal,
  setAuthModalMode,
  restoreSession,
  submitAuthForm,
  openProfileModal,
  submitProfileUpdate,
  submitPasswordChange,
  logoutUser,
} from './modules/auth.js';
import {
  map,
  zoneLayer,
  heatmapLayer,
  loadGeofenceZones,
  loadHeatmap,
  loadVehicleMarkers,
  upsertVehicleMarker,
  applyVehicleFilter,
  clearVehicleRoute,
  startZoneDrawing,
  cancelZoneDrawing,
  undoZoneDrawPoint,
  openZoneEditorModal,
  submitZoneEditor,
  initMapClickHandler,
} from './modules/map.js';
import {
  openRentalModal,
  confirmRentalModal,
  confirmEndRental,
  setFeedbackStarSelection,
  submitRentalFeedback,
  tickLiveRentalCounters,
  reserveVehicle,
  cancelVehicleReservation,
  loadDashboardData,
} from './modules/rentals.js';
import { loadWalletData, topUpWallet, redeemPromoCode } from './modules/wallet.js';
import {
  setAdminRefreshHook,
  loadAdminPanel,
  loadAuditLogs,
  exportAnalyticsReport,
  renderSimulationStatus,
  prependOpsEvent,
  toggleDemoTraffic,
  openServiceTicketModal,
  submitServiceTicket,
  submitAddVehicle,
  submitNewCoupon,
} from './modules/admin.js';
import { initRealtimeStream, reconnectRealtimeStream } from './modules/sse.js';
import { showToast } from './modules/toast.js';

async function refreshAll() {
  await Promise.all([
    loadVehicleMarkers(),
    loadDashboardData(),
    loadWalletData(),
    loadAdminPanel(),
  ]);
}

async function handleAuthenticated() {
  reconnectRealtimeStream();
  await refreshAll();
}

async function handleLoggedOut() {
  map.closePopup();
  cancelZoneDrawing();
  clearVehicleRoute();
  clearRideAdvisory();
  const cutoffBanner = document.getElementById('dk-balance-cutoff-alert');
  if (cutoffBanner) cutoffBanner.remove();
  reconnectRealtimeStream();
  await Promise.all([loadVehicleMarkers(), loadDashboardData()]);
}

function initEventListeners() {
  // Kimlik Doğrulama
  document.getElementById('open-login-btn').addEventListener('click', () => openAuthModal('login'));
  document.getElementById('open-register-btn').addEventListener('click', () => openAuthModal('register'));
  document.getElementById('tab-login-btn').addEventListener('click', () => setAuthModalMode('login'));
  document.getElementById('tab-register-btn').addEventListener('click', () => setAuthModalMode('register'));
  document.getElementById('auth-submit-btn').addEventListener('click', () => submitAuthForm(handleAuthenticated));
  document.getElementById('logout-btn').addEventListener('click', () => logoutUser(handleLoggedOut));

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
    if (digits.length > 0 && digits[0] !== '0') digits = `0${digits}`;
    digits = digits.substring(0, 11);

    let formatted = '';
    if (digits.length > 0) formatted += `(${digits.substring(0, 4)}`;
    if (digits.length >= 5) formatted += `) ${digits.substring(4, 7)}`;
    if (digits.length >= 8) formatted += `-${digits.substring(7, 9)}`;
    if (digits.length >= 10) formatted += `-${digits.substring(9, 11)}`;
    e.target.value = formatted;
  });

  // Harita Kontrolleri
  document.querySelectorAll('.dk-filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      applyVehicleFilter(chip.getAttribute('data-filter') || 'all');
    });
  });

  document.getElementById('recenter-map-btn').addEventListener('click', () => {
    map.flyTo([AMASYA_LAT, AMASYA_LON], 14, { duration: 0.6 });
  });

  const clearRouteBtn = document.getElementById('clear-route-btn');
  if (clearRouteBtn) clearRouteBtn.addEventListener('click', clearVehicleRoute);

  // Leaflet Popup Butonları (Kirala / Rezerve Et / İptal)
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
        reserveVehicle(aracId, refreshAll);
      }
      return;
    }

    const cancelReserveBtn = e.target.closest('.cancel-reserve-btn');
    if (cancelReserveBtn) {
      const aracId = cancelReserveBtn.getAttribute('data-arac-id');
      if (aracId) {
        map.closePopup();
        cancelVehicleReservation(aracId, refreshAll);
      }
    }
  });

  document.getElementById('confirm-rental-btn').addEventListener('click', () => confirmRentalModal(refreshAll));
  document.getElementById('confirm-end-rental-btn').addEventListener('click', () => confirmEndRental(refreshAll));
  document.getElementById('close-end-rental-btn').addEventListener('click', () => {
    $('#endRentalSuccessModal').modal('hide');
  });
  document.querySelectorAll('.dk-star-btn').forEach((btn) => {
    btn.addEventListener('click', () => setFeedbackStarSelection(Number(btn.getAttribute('data-star'))));
  });
  const submitFeedbackBtn = document.getElementById('submit-feedback-btn');
  if (submitFeedbackBtn) {
    submitFeedbackBtn.addEventListener('click', () => submitRentalFeedback(refreshAll));
  }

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

  // Sanal Cüzdan & Promosyon Kodu
  document.getElementById('open-wallet-btn').addEventListener('click', () => {
    loadWalletData();
    $('#walletModal').modal('show');
  });

  document.querySelectorAll('.wallet-quick-topup').forEach((btn) => {
    btn.addEventListener('click', () => topUpWallet(Number(btn.getAttribute('data-amount'))));
  });

  document.getElementById('wallet-topup-btn').addEventListener('click', () => {
    topUpWallet(Number(document.getElementById('wallet-custom-amount').value));
  });

  const walletCouponBtn = document.getElementById('wallet-coupon-btn');
  if (walletCouponBtn) {
    walletCouponBtn.addEventListener('click', () => {
      redeemPromoCode(document.getElementById('wallet-coupon-code').value);
    });
  }

  // Profil & Şifre Ayarları
  const openProfileBtn = document.getElementById('open-profile-btn');
  if (openProfileBtn) openProfileBtn.addEventListener('click', openProfileModal);
  const saveProfileBtn = document.getElementById('save-profile-btn');
  if (saveProfileBtn) saveProfileBtn.addEventListener('click', submitProfileUpdate);
  const savePasswordBtn = document.getElementById('save-password-btn');
  if (savePasswordBtn) savePasswordBtn.addEventListener('click', submitPasswordChange);

  // Admin Filo, Servis, Bölge Çizim, Analitik, Tarife/Kupon/Üye & Demo Trafik
  document.getElementById('open-add-vehicle-btn').addEventListener('click', () => {
    clearBoxError('add-vehicle-error');
    document.getElementById('new-vehicle-model').value = '';
    if (state.selectedDropoffCoords) {
      document.getElementById('new-vehicle-lat').value = state.selectedDropoffCoords.lat.toFixed(5);
      document.getElementById('new-vehicle-lon').value = state.selectedDropoffCoords.lon.toFixed(5);
    }
    $('#addVehicleModal').modal('show');
  });

  document.getElementById('submit-add-vehicle-btn').addEventListener('click', submitAddVehicle);

  const createCouponBtn = document.getElementById('create-coupon-btn');
  if (createCouponBtn) createCouponBtn.addEventListener('click', submitNewCoupon);

  document.querySelectorAll('.dk-admin-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-admin-tab');
      if (!target) return;
      document.querySelectorAll('.dk-admin-tab').forEach((t) =>
        t.classList.toggle('is-active', t === tab)
      );
      ['fleet', 'service', 'zones', 'ops', 'analytics', 'manage'].forEach((name) => {
        const panel = document.getElementById(`admin-tab-${name}`);
        if (panel) panel.classList.toggle('d-none', name !== target);
      });
    });
  });

  document.querySelectorAll('.dk-audit-filter').forEach((btn) => {
    btn.addEventListener('click', () => {
      loadAuditLogs(btn.getAttribute('data-audit-level') || '');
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
  if (submitZoneBtn) submitZoneBtn.addEventListener('click', () => submitZoneEditor(loadAdminPanel));

  const exportCsvBtn = document.getElementById('export-csv-btn');
  if (exportCsvBtn) exportCsvBtn.addEventListener('click', () => exportAnalyticsReport('csv'));
  const exportJsonBtn = document.getElementById('export-json-btn');
  if (exportJsonBtn) exportJsonBtn.addEventListener('click', () => exportAnalyticsReport('json'));

  const demoToggle = document.getElementById('demo-traffic-toggle');
  if (demoToggle) {
    demoToggle.addEventListener('change', (e) => toggleDemoTraffic(e.target.checked));
  }
}

function clearRideAdvisory() {
  const existing = document.getElementById('dk-ride-advisory');
  if (existing) existing.remove();
}

function renderRideAdvisory(payload) {
  if (!payload || !payload.active || !state.currentUser) {
    clearRideAdvisory();
    return;
  }

  const mainCol = document.querySelector('.dk-main-col');
  if (!mainCol) return;

  let strip = document.getElementById('dk-ride-advisory');
  if (!strip) {
    strip = document.createElement('div');
    strip.id = 'dk-ride-advisory';
    strip.className = 'dk-ride-advisory';
    strip.setAttribute('role', 'status');
    mainCol.prepend(strip);
  }

  strip.textContent = '';
  const parts = [];
  if (payload.lowSpeedZone) {
    parts.push(
      `Düşük Hız Bölgesi: ${payload.lowSpeedZone.ad} (Maks. ${payload.lowSpeedZone.maxSpeedKmh} km/s)`
    );
  }
  if (payload.lowBalanceWarning) {
    const minText =
      payload.remainingMinutes <= 0
        ? '1 dk altı'
        : `~${payload.remainingMinutes} dk`;
    parts.push(
      `Düşük Bakiye: Kalan ${minText} (${payload.remainingBalanceTL || '0.00 TL'})`
    );
  }

  const msg = document.createElement('span');
  msg.textContent = parts.join(' · ');
  strip.appendChild(msg);

  if (payload.lowBalanceWarning) {
    const walletBtn = document.createElement('button');
    walletBtn.type = 'button';
    walletBtn.className = 'dk-btn dk-btn--primary dk-btn--sm ml-2';
    walletBtn.textContent = 'Bakiye Yükle';
    walletBtn.addEventListener('click', () => {
      loadWalletData();
      $('#walletModal').modal('show');
    });
    strip.appendChild(walletBtn);
  }
}

function showAutoEndBanner(payload) {
  clearRideAdvisory();
  if (!payload) return;
  if (payload.reason !== 'balance_exhausted' && payload.reason !== 'battery_depleted') return;
  if (!state.currentUser) return;
  const isOwner = Number(payload.kullaniciId) === Number(state.currentUser.kullaniciId);
  if (!isOwner) return;

  const existing = document.getElementById('dk-balance-cutoff-alert');
  if (existing) existing.remove();

  const workspace = document.querySelector('.dk-workspace');
  if (!workspace) return;

  const banner = document.createElement('div');
  banner.id = 'dk-balance-cutoff-alert';
  banner.className = `alert ${payload.reason === 'battery_depleted' ? 'alert-danger' : 'alert-warning'} d-flex align-items-center justify-content-between mb-3`;
  banner.setAttribute('role', 'alert');

  const text = document.createElement('span');
  text.textContent =
    payload.reason === 'battery_depleted'
      ? `Scooter bataryası %0 seviyesine ulaştığı için #${payload.kiralamaId} numaralı sürüşünüz otomatik sonlandırıldı (${payload.toplamUcret || '0.00 TL'}).`
      : `Cüzdan bakiyeniz tükendiği için #${payload.kiralamaId} numaralı sürüşünüz otomatik olarak sonlandırıldı (${payload.toplamUcret || '0.00 TL'}).`;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'close ml-3';
  closeBtn.setAttribute('aria-label', 'Kapat');
  closeBtn.innerHTML = '&times;';
  closeBtn.addEventListener('click', () => banner.remove());

  banner.appendChild(text);
  banner.appendChild(closeBtn);
  workspace.prepend(banner);
}

async function bootstrap() {
  setAdminRefreshHook(refreshAll);
  setUnauthorizedHandler(() => {
    if (!state.currentUser) return;
    clearRideAdvisory();
    logoutUser(handleLoggedOut);
    showToast('Oturum süreniz doldu. Lütfen tekrar giriş yapın.', 'warning');
    openAuthModal('login');
  });

  initDarkMode();
  initMapClickHandler();
  initEventListeners();
  await restoreSession();
  await Promise.all([loadGeofenceZones(), refreshAll()]);

  initRealtimeStream({
    onVehicleUpdated: upsertVehicleMarker,
    onOpsEvent: prependOpsEvent,
    onSimulationStatus: (status) => renderSimulationStatus(Boolean(status.active), status.intervalMs),
    onZonesUpdated: () => {
      loadGeofenceZones();
      loadAdminPanel();
    },
    onRideAdvisory: renderRideAdvisory,
    onRentalEnded: showAutoEndBanner,
    onFleetRefresh: refreshAll,
  });

  setInterval(tickLiveRentalCounters, 1000);
  setInterval(loadDashboardData, 30000);
}

bootstrap();
