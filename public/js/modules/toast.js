const TOAST_DURATION_MS = 4200;

function ensureToastContainer() {
  let container = document.getElementById('dk-toast-stack');
  if (!container) {
    container = document.createElement('div');
    container.id = 'dk-toast-stack';
    container.className = 'dk-toast-stack';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'false');
    document.body.appendChild(container);
  }
  return container;
}

export function showToast(message, type = 'info', durationMs = TOAST_DURATION_MS) {
  if (!message) return;
  const container = ensureToastContainer();
  const safeType = ['info', 'success', 'warning', 'danger'].includes(type) ? type : 'info';

  const toast = document.createElement('div');
  toast.className = `dk-toast dk-toast--${safeType}`;
  toast.setAttribute('role', safeType === 'danger' ? 'alert' : 'status');

  const text = document.createElement('span');
  text.className = 'dk-toast-msg';
  text.textContent = String(message);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'dk-toast-close';
  closeBtn.setAttribute('aria-label', 'Bildirimi kapat');
  closeBtn.textContent = '×';

  const dismiss = () => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 180);
  };
  closeBtn.addEventListener('click', dismiss);

  toast.appendChild(text);
  toast.appendChild(closeBtn);
  container.appendChild(toast);

  if (durationMs > 0) {
    setTimeout(dismiss, durationMs);
  }
}
