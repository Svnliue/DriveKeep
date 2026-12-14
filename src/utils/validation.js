const ALLOWED_DRIVE_MODES = new Set(['Eko', 'Standart', 'Spor']);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parsePositiveInt(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function parseCoordinates(latRaw, lonRaw) {
  if (latRaw === undefined || lonRaw === undefined || latRaw === '' || lonRaw === '') {
    return null;
  }
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return null;
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return null;
  }
  return { lat, lon };
}

function normalizeEmail(rawEmail) {
  if (typeof rawEmail !== 'string') return null;
  const email = rawEmail.trim().toLowerCase();
  if (!email || email.length > 100 || !EMAIL_REGEX.test(email)) {
    return null;
  }
  return email;
}

function normalizePhone(rawPhone) {
  if (typeof rawPhone !== 'string' && typeof rawPhone !== 'number') return null;
  let digits = String(rawPhone).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('90')) {
    digits = '0' + digits.slice(2);
  } else if (digits.length === 10 && digits.startsWith('5')) {
    digits = '0' + digits;
  }
  if (!/^0\d{10}$/.test(digits)) {
    return null;
  }
  return digits;
}

function normalizeName(rawName) {
  if (typeof rawName !== 'string') return null;
  const cleaned = rawName.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 2 || cleaned.length > 100) {
    return null;
  }
  return cleaned
    .split(' ')
    .map((word) => word.charAt(0).toLocaleUpperCase('tr-TR') + word.slice(1).toLocaleLowerCase('tr-TR'))
    .join(' ');
}

function validateDriveMode(rawMode) {
  if (rawMode === undefined || rawMode === null || rawMode === '') {
    return 'Standart';
  }
  if (typeof rawMode !== 'string' || !ALLOWED_DRIVE_MODES.has(rawMode)) {
    return null;
  }
  return rawMode;
}

function calculateDurationMinutes(seconds) {
  const numericSeconds = Number(seconds);
  if (!Number.isFinite(numericSeconds) || numericSeconds <= 0) {
    return 1;
  }
  return Math.max(1, Math.ceil(numericSeconds / 60));
}

function formatPriceTL(amount) {
  const numeric = Number(amount);
  const safe = Number.isFinite(numeric) && numeric >= 0 ? numeric : 0;
  return `${safe.toFixed(2)} TL`;
}

module.exports = {
  ALLOWED_DRIVE_MODES,
  parsePositiveInt,
  parseCoordinates,
  normalizeEmail,
  normalizePhone,
  normalizeName,
  validateDriveMode,
  calculateDurationMinutes,
  formatPriceTL,
};
