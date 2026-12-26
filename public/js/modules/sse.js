import { API_URL } from './state.js';
import { getAuthToken } from './api.js';

let activeSource = null;
let lastHandlers = null;

function setLiveBadge(connected) {
  const badge = document.getElementById('live-status-badge');
  if (!badge) return;
  badge.className = connected ? 'dk-live-pill is-connected' : 'dk-live-pill';
  badge.innerHTML = connected
    ? '<span class="dk-live-dot"></span> Canlı Akış'
    : '<span class="dk-live-dot"></span> Bağlanıyor';
}

export function initRealtimeStream(handlers) {
  if (typeof EventSource === 'undefined') return null;
  lastHandlers = handlers || lastHandlers || {};

  if (activeSource) {
    activeSource.close();
    activeSource = null;
  }

  const token = getAuthToken();
  const streamUrl = token
    ? `${API_URL}/stream?token=${encodeURIComponent(token)}`
    : `${API_URL}/stream`;
  const source = new EventSource(streamUrl);
  activeSource = source;

  const {
    onVehicleUpdated,
    onOpsEvent,
    onSimulationStatus,
    onZonesUpdated,
    onRentalEnded,
    onRideAdvisory,
    onFleetRefresh,
  } = lastHandlers;

  source.addEventListener('connected', () => setLiveBadge(true));
  source.addEventListener('open', () => setLiveBadge(true));
  source.addEventListener('error', () => setLiveBadge(false));

  source.addEventListener('vehicle:updated', (event) => {
    try {
      const vehicle = JSON.parse(event.data);
      if (onVehicleUpdated) onVehicleUpdated(vehicle);
    } catch (err) {
      console.error('SSE vehicle:updated parse hatası:', err);
    }
  });

  source.addEventListener('ops:event', (event) => {
    try {
      const entry = JSON.parse(event.data);
      if (onOpsEvent) onOpsEvent(entry);
    } catch (err) {
      console.error('SSE ops:event parse hatası:', err);
    }
  });

  source.addEventListener('simulation:status', (event) => {
    try {
      const status = JSON.parse(event.data);
      if (onSimulationStatus) onSimulationStatus(status);
    } catch (err) {
      console.error('SSE simulation:status parse hatası:', err);
    }
  });

  source.addEventListener('zones:updated', () => {
    if (onZonesUpdated) onZonesUpdated();
  });

  source.addEventListener('ride:advisory', (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (onRideAdvisory) onRideAdvisory(payload);
    } catch {
      // ignore parse error
    }
  });

  source.addEventListener('rental:started', () => onFleetRefresh && onFleetRefresh());
  source.addEventListener('rental:ended', (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (onRentalEnded) onRentalEnded(payload);
    } catch {
      // ignore parse error
    }
    if (onFleetRefresh) onFleetRefresh();
  });
  source.addEventListener('fleet:updated', () => onFleetRefresh && onFleetRefresh());

  return source;
}

export function reconnectRealtimeStream() {
  if (!lastHandlers) return null;
  return initRealtimeStream(lastHandlers);
}
