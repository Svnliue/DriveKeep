import { API_URL, state, clearBoxError, showBoxError } from './state.js';
import { getAuthToken, setAuthToken, apiFetch } from './api.js';
import { showToast } from './toast.js';

function syncThemeIcon() {
  const icon = document.getElementById('theme-icon');
  if (!icon) return;
  const isDark = document.body.classList.contains('dark-mode');
  icon.className = isDark ? 'fas fa-sun' : 'fas fa-moon';
}

export function initDarkMode() {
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

export function renderAuthState() {
  const guestControls = document.getElementById('auth-guest-controls');
  const userControls = document.getElementById('auth-user-controls');
  const adminPanel = document.getElementById('admin-panel');
  const drawBtn = document.getElementById('start-zone-draw-btn');

  if (state.currentUser) {
    guestControls.classList.remove('d-flex');
    guestControls.classList.add('d-none');
    userControls.classList.remove('d-none');
    userControls.classList.add('d-flex');

    const roleBadge = document.getElementById('header-user-role');
    const isAdmin = state.currentUser.rol === 'admin';
    roleBadge.textContent = isAdmin ? 'Admin' : 'Üye';
    roleBadge.className = isAdmin ? 'dk-role-tag is-admin' : 'dk-role-tag';
    document.getElementById('header-user-name').textContent = state.currentUser.adSoyad;

    if (state.currentUser.bakiye !== undefined && state.currentUser.bakiye !== null) {
      document.getElementById('header-wallet-balance').textContent = `${Number(state.currentUser.bakiye).toFixed(2)} TL`;
    }

    if (adminPanel) adminPanel.classList.toggle('d-none', !isAdmin);
    if (drawBtn) drawBtn.classList.toggle('d-none', !isAdmin);
  } else {
    userControls.classList.remove('d-flex');
    userControls.classList.add('d-none');
    guestControls.classList.remove('d-none');
    guestControls.classList.add('d-flex');
    if (adminPanel) adminPanel.classList.add('d-none');
    if (drawBtn) drawBtn.classList.add('d-none');
  }
}

export function setAuthModalMode(mode) {
  state.authMode = mode;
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

export function openAuthModal(mode = 'login') {
  setAuthModalMode(mode);
  $('#authModal').modal('show');
}

export async function restoreSession() {
  if (!getAuthToken()) {
    state.currentUser = null;
    renderAuthState();
    return;
  }

  try {
    const res = await apiFetch('/auth/me');
    if (!res.ok) {
      setAuthToken(null);
      state.currentUser = null;
    } else {
      const data = await res.json();
      state.currentUser = data.user;
    }
  } catch {
    state.currentUser = null;
  }
  renderAuthState();
}

export async function submitAuthForm(onAuthenticated) {
  clearBoxError('auth-form-error');
  const btn = document.getElementById('auth-submit-btn');
  btn.disabled = true;

  try {
    let endpoint = '/auth/login';
    let payload;

    if (state.authMode === 'login') {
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
    state.currentUser = data.user;
    renderAuthState();
    $('#authModal').modal('hide');
    if (onAuthenticated) await onAuthenticated();
  } catch {
    showBoxError('auth-form-error', 'Sunucuya bağlanılamadı.');
  } finally {
    btn.disabled = false;
  }
}

export function openProfileModal() {
  if (!state.currentUser) return;
  clearBoxError('profile-error');
  document.getElementById('profile-name').value = state.currentUser.adSoyad || '';
  document.getElementById('profile-phone').value = state.currentUser.telefon || '';
  document.getElementById('profile-email').value = state.currentUser.eposta || '';
  document.getElementById('profile-current-password').value = '';
  document.getElementById('profile-new-password').value = '';
  $('#profileModal').modal('show');
}

export async function submitProfileUpdate() {
  clearBoxError('profile-error');
  const adSoyad = document.getElementById('profile-name').value.trim();
  const telefon = document.getElementById('profile-phone').value.replace(/\D/g, '');
  const btn = document.getElementById('save-profile-btn');
  if (btn) btn.disabled = true;

  try {
    const res = await apiFetch('/auth/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adSoyad, telefon }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showBoxError('profile-error', data.message || 'Profil güncellenemedi.');
      return;
    }
    if (data.token) setAuthToken(data.token);
    if (data.user) state.currentUser = data.user;
    renderAuthState();
    showToast(data.message || 'Profil güncellendi.', 'success');
  } catch {
    showBoxError('profile-error', 'Sunucuya bağlanılamadı.');
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function submitPasswordChange() {
  clearBoxError('profile-error');
  const mevcutSifre = document.getElementById('profile-current-password').value;
  const yeniSifre = document.getElementById('profile-new-password').value;
  const btn = document.getElementById('save-password-btn');
  if (btn) btn.disabled = true;

  try {
    const res = await apiFetch('/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mevcutSifre, yeniSifre }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showBoxError('profile-error', data.message || 'Şifre güncellenemedi.');
      return;
    }
    document.getElementById('profile-current-password').value = '';
    document.getElementById('profile-new-password').value = '';
    showToast(data.message || 'Şifreniz güncellendi.', 'success');
  } catch {
    showBoxError('profile-error', 'Sunucuya bağlanılamadı.');
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function logoutUser(onLoggedOut) {
  setAuthToken(null);
  state.currentUser = null;
  renderAuthState();
  if (onLoggedOut) onLoggedOut();
}
