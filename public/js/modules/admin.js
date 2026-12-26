import {
  state,
  cleanModelName,
  clearBoxError,
  showBoxError,
  createStatusBadge,
} from './state.js';
import { apiFetch } from './api.js';
import { loadGeofenceZones } from './map.js';
import { showToast } from './toast.js';

let fleetRefreshHook = null;
let activeAuditLevel = '';

export function setAdminRefreshHook(fn) {
  fleetRefreshHook = fn;
}

async function triggerFleetRefresh() {
  if (fleetRefreshHook) {
    await fleetRefreshHook();
  }
}

export async function loadAuditLogs(level = activeAuditLevel) {
  if (!state.currentUser || state.currentUser.rol !== 'admin') return;
  activeAuditLevel = level || '';
  document.querySelectorAll('.dk-audit-filter').forEach((btn) => {
    btn.classList.toggle('is-active', (btn.getAttribute('data-audit-level') || '') === activeAuditLevel);
  });

  try {
    const query = activeAuditLevel
      ? `/admin/audit?limit=60&level=${encodeURIComponent(activeAuditLevel)}`
      : '/admin/audit?limit=60';
    const res = await apiFetch(query);
    if (!res.ok) return;
    const data = await res.json();
    state.cachedOpsEvents = Array.isArray(data.events) ? data.events : [];
    renderOpsEventFeed(state.cachedOpsEvents);
  } catch (err) {
    console.error('Audit logları alınamadı:', err);
  }
}

export async function loadAdminPanel() {
  if (!state.currentUser || state.currentUser.rol !== 'admin') return;

  try {
    const [
      summaryRes,
      vehiclesRes,
      serviceRes,
      simRes,
      zonesRes,
      analyticsRes,
      pricingRes,
      couponsRes,
      usersRes,
    ] = await Promise.all([
      apiFetch('/admin/ozet'),
      apiFetch('/araclar/konum'),
      apiFetch('/admin/servis'),
      apiFetch('/admin/simulasyon'),
      apiFetch('/admin/bolgeler'),
      apiFetch('/admin/analitik'),
      apiFetch('/admin/tarifeler'),
      apiFetch('/admin/kuponlar'),
      apiFetch('/admin/kullanicilar'),
    ]);

    if (summaryRes.ok) {
      const summary = await summaryRes.json();
      document.getElementById('kpi-total').textContent = summary.toplam_arac;
      document.getElementById('kpi-available').textContent = summary.musait_arac;
      const reservedEl = document.getElementById('kpi-reserved');
      if (reservedEl) reservedEl.textContent = summary.rezerve_arac ?? 0;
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
      state.cachedServiceTeams = serviceData.ekipler || [];
      renderServiceTeams(state.cachedServiceTeams);
      renderServiceTickets(serviceData.talepler || []);
    }

    if (simRes.ok) {
      const simData = await simRes.json();
      renderSimulationStatus(Boolean(simData.active), simData.intervalMs);
      if (activeAuditLevel) {
        await loadAuditLogs(activeAuditLevel);
      } else {
        state.cachedOpsEvents = Array.isArray(simData.events) ? simData.events : [];
        renderOpsEventFeed(state.cachedOpsEvents);
      }
    }

    if (zonesRes.ok) {
      const zones = await zonesRes.json();
      renderAdminZones(zones);
    }

    if (analyticsRes.ok) {
      const analyticsData = await analyticsRes.json();
      renderAnalyticsPanel(analyticsData);
    }

    if (pricingRes.ok) {
      renderAdminPricing(await pricingRes.json());
    }
    if (couponsRes.ok) {
      renderAdminCoupons(await couponsRes.json());
    }
    if (usersRes.ok) {
      renderAdminUsers(await usersRes.json());
    }
  } catch (err) {
    console.error('Admin panel yüklenemedi:', err);
  }
}

export function renderAnalyticsPanel(data) {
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

export async function exportAnalyticsReport(format) {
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
  try {
    const res = await apiFetch(`/admin/bolgeler/${bolgeId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aktif }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.message || 'Bölge durumu güncellenemedi.', 'warning');
      return;
    }
    showToast(data.message || 'Bölge güncellendi.', 'success');
    await Promise.all([loadGeofenceZones(), loadAdminPanel()]);
  } catch {
    showToast('Sunucuya bağlanılamadı.', 'danger');
  }
}

async function adminDeleteZone(bolgeId) {
  try {
    const res = await apiFetch(`/admin/bolgeler/${bolgeId}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.message || 'Bölge silinemedi.', 'warning');
      return;
    }
    showToast(data.message || 'Geofence bölgesi silindi.', 'info');
    await Promise.all([loadGeofenceZones(), loadAdminPanel()]);
  } catch {
    showToast('Sunucuya bağlanılamadı.', 'danger');
  }
}

export function renderSimulationStatus(active, intervalMs = 7000) {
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
  if (labelEl) labelEl.textContent = active ? 'Çalışıyor' : 'Başlat';
}

export function renderOpsEventFeed(events) {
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

export function prependOpsEvent(entry) {
  if (!entry || !state.currentUser || state.currentUser.rol !== 'admin') return;
  if (state.cachedOpsEvents.some((item) => item.id === entry.id)) return;
  state.cachedOpsEvents.unshift(entry);
  if (state.cachedOpsEvents.length > 40) state.cachedOpsEvents.length = 40;
  renderOpsEventFeed(state.cachedOpsEvents);
}

export async function toggleDemoTraffic(active) {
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
        state.cachedOpsEvents = data.events;
        renderOpsEventFeed(state.cachedOpsEvents);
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
        navigator.clipboard.writeText(
          `${team.ekip_adi} | ${team.sorumlu_ad} | ${team.telefon} | ${team.eposta}`
        );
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

    row.insertCell().textContent = ticket.ekip_adi ? `${ticket.ekip_adi}` : 'Atanmadı';

    const statusCell = row.insertCell();
    const stBadge = document.createElement('span');
    stBadge.className =
      ticket.durum === 'tamamlandi'
        ? 'dk-badge dk-badge--success'
        : ticket.durum === 'serviste'
          ? 'dk-badge dk-badge--sky'
          : 'dk-badge dk-badge--warn';
    stBadge.textContent =
      ticket.durum === 'tamamlandi'
        ? 'Tamamlandı'
        : ticket.durum === 'serviste'
          ? 'Serviste'
          : 'Açık';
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
      startBtn.addEventListener('click', () =>
        updateServiceTicketStatus(ticket.talep_id, 'serviste', false)
      );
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

export function openServiceTicketModal(preselectAracId = null) {
  clearBoxError('service-ticket-error');

  const vehicleSelect = document.getElementById('service-vehicle-select');
  vehicleSelect.textContent = '';
  const selectableVehicles = Array.from(state.vehiclesById.values()).filter(
    (v) => v.durum !== 'kiralandi'
  );
  selectableVehicles.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v.arac_id;
    const bat =
      v.batarya_seviyesi !== null && v.batarya_seviyesi !== undefined
        ? ` · %${Math.round(Number(v.batarya_seviyesi))}`
        : '';
    opt.textContent = `#${v.arac_id} ${cleanModelName(v.model)} (${v.tur_adi}${bat})`;
    if (preselectAracId && Number(v.arac_id) === Number(preselectAracId)) {
      opt.selected = true;
    }
    vehicleSelect.appendChild(opt);
  });

  const teamSelect = document.getElementById('service-team-select');
  teamSelect.textContent = '';
  state.cachedServiceTeams.forEach((team) => {
    const opt = document.createElement('option');
    opt.value = team.ekip_id;
    opt.textContent = `${team.ekip_adi} (${team.sorumlu_ad})`;
    teamSelect.appendChild(opt);
  });

  document.getElementById('service-notes').value = '';
  $('#serviceTicketModal').modal('show');
}

export async function submitServiceTicket() {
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
    await triggerFleetRefresh();
  } catch {
    showBoxError('service-ticket-error', 'Sunucuya bağlanılamadı.');
  }
}

async function updateServiceTicketStatus(talepId, durum, sarjEt) {
  try {
    const res = await apiFetch(`/admin/servis/talepler/${talepId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durum, sarjEt }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.message || 'Servis talebi güncellenemedi.', 'warning');
      return;
    }
    showToast(data.message || 'Servis talebi güncellendi.', 'success');
    await triggerFleetRefresh();
  } catch {
    showToast('Sunucuya bağlanılamadı.', 'danger');
  }
}

async function adminChargeVehicle(aracId) {
  try {
    const res = await apiFetch(`/admin/araclar/${aracId}/sarj`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bataryaSeviyesi: 100 }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.message || 'Araç şarj edilemedi.', 'warning');
      return;
    }
    showToast(data.message || 'Batarya %100 seviyesine getirildi.', 'success');
    await triggerFleetRefresh();
  } catch {
    showToast('Sunucuya bağlanılamadı.', 'danger');
  }
}

async function adminSetVehicleStatus(aracId, durum) {
  try {
    const res = await apiFetch(`/admin/araclar/${aracId}/durum`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durum }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.message || 'Araç durumu değiştirilemedi.', 'warning');
      return;
    }
    showToast(data.message || 'Araç durumu güncellendi.', 'success');
    await triggerFleetRefresh();
  } catch {
    showToast('Sunucuya bağlanılamadı.', 'danger');
  }
}

export async function submitAddVehicle() {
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
    showToast(data.message || 'Yeni araç filoya eklendi.', 'success');
    await triggerFleetRefresh();
  } catch {
    showBoxError('add-vehicle-error', 'Sunucuya bağlanılamadı.');
  }
}

function renderAdminPricing(models) {
  const tbody = document.querySelector('#admin-pricing-table tbody');
  if (!tbody) return;
  tbody.textContent = '';

  models.forEach((m) => {
    const row = tbody.insertRow();
    row.insertCell().textContent = m.model_adi;

    const openCell = row.insertCell();
    const openInput = document.createElement('input');
    openInput.type = 'number';
    openInput.className = 'form-control form-control-sm mono';
    openInput.min = '0';
    openInput.max = '500';
    openInput.step = '0.5';
    openInput.style.maxWidth = '110px';
    openInput.value = Number(m.acilis_ucreti).toFixed(2);
    openCell.appendChild(openInput);

    const minCell = row.insertCell();
    const minInput = document.createElement('input');
    minInput.type = 'number';
    minInput.className = 'form-control form-control-sm mono';
    minInput.min = '0';
    minInput.max = '200';
    minInput.step = '0.5';
    minInput.style.maxWidth = '110px';
    minInput.value = Number(m.dakika_ucreti).toFixed(2);
    minCell.appendChild(minInput);

    const actionCell = row.insertCell();
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'dk-btn dk-btn--primary dk-btn--sm';
    saveBtn.textContent = 'Kaydet';
    saveBtn.addEventListener('click', async () => {
      try {
        const res = await apiFetch(`/admin/tarifeler/${m.model_id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            acilisUcreti: Number(openInput.value),
            dakikaUcreti: Number(minInput.value),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(data.message || 'Tarife güncellenemedi.', 'warning');
          return;
        }
        showToast(data.message || 'Tarife güncellendi.', 'success');
        await triggerFleetRefresh();
      } catch {
        showToast('Sunucuya bağlanılamadı.', 'danger');
      }
    });
    actionCell.appendChild(saveBtn);
  });
}

function renderAdminCoupons(coupons) {
  const tbody = document.querySelector('#admin-coupons-table tbody');
  if (!tbody) return;
  tbody.textContent = '';

  coupons.forEach((c) => {
    const row = tbody.insertRow();
    const codeCell = row.insertCell();
    codeCell.className = 'mono font-weight-bold';
    codeCell.textContent = c.kod;

    const amtCell = row.insertCell();
    amtCell.className = 'mono';
    amtCell.textContent = `${Number(c.tutar).toFixed(2)} TL`;

    const useCell = row.insertCell();
    useCell.className = 'mono';
    useCell.textContent = `${c.kullanim_sayisi} / ${c.kullanim_limiti}`;

    const stCell = row.insertCell();
    const badge = document.createElement('span');
    badge.className = c.aktif ? 'dk-badge dk-badge--success' : 'dk-badge dk-badge--muted';
    badge.textContent = c.aktif ? 'Aktif' : 'Pasif';
    stCell.appendChild(badge);

    const actCell = row.insertCell();
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'dk-btn dk-btn--ghost dk-btn--sm';
    toggleBtn.textContent = c.aktif ? 'Pasifleştir' : 'Aktifleştir';
    toggleBtn.addEventListener('click', async () => {
      try {
        const res = await apiFetch(`/admin/kuponlar/${c.kod_id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ aktif: !c.aktif }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(data.message || 'Kupon güncellenemedi.', 'warning');
          return;
        }
        showToast(data.message || 'Kupon güncellendi.', 'success');
        await loadAdminPanel();
      } catch {
        showToast('Sunucuya bağlanılamadı.', 'danger');
      }
    });
    actCell.appendChild(toggleBtn);
  });
}

export async function submitNewCoupon() {
  const codeEl = document.getElementById('new-coupon-code');
  const amtEl = document.getElementById('new-coupon-amount');
  const limitEl = document.getElementById('new-coupon-limit');
  const kod = codeEl ? codeEl.value.trim().toUpperCase() : '';
  const tutar = amtEl ? Number(amtEl.value) : 0;
  const kullanimLimiti = limitEl ? Number(limitEl.value) || 100 : 100;

  try {
    const res = await apiFetch('/admin/kuponlar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kod, tutar, kullanimLimiti }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.message || 'Kupon oluşturulamadı.', 'warning');
      return;
    }
    if (codeEl) codeEl.value = '';
    if (amtEl) amtEl.value = '';
    showToast(data.message || 'Promosyon kodu oluşturuldu.', 'success');
    await loadAdminPanel();
  } catch {
    showToast('Sunucuya bağlanılamadı.', 'danger');
  }
}

function renderAdminUsers(users) {
  const tbody = document.querySelector('#admin-users-table tbody');
  if (!tbody) return;
  tbody.textContent = '';

  users.forEach((u) => {
    const row = tbody.insertRow();
    const idCell = row.insertCell();
    idCell.className = 'mono';
    idCell.textContent = `#${u.kullanici_id}`;

    row.insertCell().textContent = u.ad_soyad;
    row.insertCell().textContent = u.eposta;

    const roleCell = row.insertCell();
    const roleBadge = document.createElement('span');
    roleBadge.className = u.rol === 'admin' ? 'dk-badge dk-badge--warn' : 'dk-badge dk-badge--muted';
    roleBadge.textContent = u.rol === 'admin' ? 'Admin' : 'Üye';
    roleCell.appendChild(roleBadge);

    const balCell = row.insertCell();
    balCell.className = 'mono';
    balCell.textContent = u.bakiye_tl || `${Number(u.bakiye).toFixed(2)} TL`;

    const stCell = row.insertCell();
    const stBadge = document.createElement('span');
    stBadge.className = u.aktif ? 'dk-badge dk-badge--success' : 'dk-badge dk-badge--danger';
    stBadge.textContent = u.aktif ? 'Aktif' : 'Askıda';
    stCell.appendChild(stBadge);

    const actCell = row.insertCell();
    const isSelf = state.currentUser && Number(state.currentUser.kullaniciId) === Number(u.kullanici_id);
    if (isSelf) {
      actCell.textContent = 'Mevcut Oturum';
      actCell.className = 'text-muted small';
      return;
    }

    const actions = document.createElement('div');
    actions.className = 'dk-action-row';

    const suspendBtn = document.createElement('button');
    suspendBtn.type = 'button';
    suspendBtn.className = u.aktif ? 'dk-btn dk-btn--danger-soft dk-btn--sm' : 'dk-btn dk-btn--ghost dk-btn--sm';
    suspendBtn.textContent = u.aktif ? 'Askıya Al' : 'Aktifleştir';
    suspendBtn.addEventListener('click', () => adminUpdateUser(u.kullanici_id, { aktif: !u.aktif }));
    actions.appendChild(suspendBtn);

    const roleBtn = document.createElement('button');
    roleBtn.type = 'button';
    roleBtn.className = 'dk-btn dk-btn--ghost dk-btn--sm';
    roleBtn.textContent = u.rol === 'admin' ? 'Üye Yap' : 'Admin Yap';
    roleBtn.addEventListener('click', () =>
      adminUpdateUser(u.kullanici_id, { rol: u.rol === 'admin' ? 'user' : 'admin' })
    );
    actions.appendChild(roleBtn);

    actCell.appendChild(actions);
  });
}

async function adminUpdateUser(kullaniciId, patch) {
  try {
    const res = await apiFetch(`/admin/kullanicilar/${kullaniciId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.message || 'Kullanıcı güncellenemedi.', 'warning');
      return;
    }
    showToast(data.message || 'Kullanıcı hesabı güncellendi.', 'success');
    await loadAdminPanel();
  } catch {
    showToast('Sunucuya bağlanılamadı.', 'danger');
  }
}
