export const API_URL = '/api';
export const AMASYA_LAT = 40.6525;
export const AMASYA_LON = 35.835;
export const TOKEN_STORAGE_KEY = 'drivekeep_token';

export const PIN_SVGS = {
  scooter:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="18" r="2.2"/><path d="M8.5 18H14l2.8-8.5H19"/><path d="M13 6h3.2"/></svg>',
  bike:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17.5" r="3"/><circle cx="18.5" cy="17.5" r="3"/><path d="M15 6h3l1 4"/><path d="M5.5 17.5L10 9h5l-3.5 8.5"/><path d="M10 9l-2-3H6"/></svg>',
  maintenance:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
};

export const state = {
  currentUser: null,
  authMode: 'login',
  pendingRentalData: null,
  selectedDropoffCoords: null,
  activeVehicleFilter: 'all',
  vehiclesById: new Map(),
  vehicleMarkersById: new Map(),
  cachedServiceTeams: [],
  cachedOpsEvents: [],
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function cleanModelName(name) {
  return name ? String(name).replace(/\s*\(\d+\)$/, '') : 'Bilinmiyor';
}

export function showBoxError(elementId, message) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = message;
  el.classList.remove('d-none');
}

export function clearBoxError(elementId) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = '';
  el.classList.add('d-none');
}

export function createStatusBadge(durum) {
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
