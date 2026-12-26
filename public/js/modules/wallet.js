import { state, clearBoxError, showBoxError } from './state.js';
import { apiFetch } from './api.js';
import { showToast } from './toast.js';

export async function loadWalletData() {
  if (!state.currentUser) return;
  clearBoxError('wallet-error');

  try {
    const res = await apiFetch('/cuzdan');
    if (!res.ok) return;
    const data = await res.json();

    state.currentUser.bakiye = data.bakiye;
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

export async function topUpWallet(tutar) {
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
    showToast(data.message || 'Bakiye yüklendi.', 'success');
    await loadWalletData();
  } catch {
    showBoxError('wallet-error', 'Sunucuya bağlanılamadı.');
  }
}

export async function redeemPromoCode(rawCode) {
  clearBoxError('wallet-error');
  const kod = String(rawCode || '').trim().toUpperCase();
  if (kod.length < 3) {
    showBoxError('wallet-error', 'Lütfen geçerli bir promosyon kodu girin.');
    return;
  }

  try {
    const res = await apiFetch('/cuzdan/kupon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kod }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showBoxError('wallet-error', data.message || 'Promosyon kodu uygulanamadı.');
      return;
    }

    const input = document.getElementById('wallet-coupon-code');
    if (input) input.value = '';
    showToast(data.message || 'Promosyon kodu uygulandı!', 'success');
    await loadWalletData();
  } catch {
    showBoxError('wallet-error', 'Sunucuya bağlanılamadı.');
  }
}
