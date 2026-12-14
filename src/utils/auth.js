const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const SCRYPT_KEYLEN = 64;
const DEV_FALLBACK_SECRET = 'drivekeep-dev-only-jwt-secret-change-in-production';

function getJwtSecret(env = process.env) {
  if (env.JWT_SECRET && env.JWT_SECRET.trim().length >= 16) {
    return env.JWT_SECRET.trim();
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable must be set (min 16 chars) in production.');
  }
  return DEV_FALLBACK_SECRET;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, expectedBuf.length);
  if (derivedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

function signToken(user, env = process.env) {
  const payload = {
    sub: String(user.kullanici_id ?? user.kullaniciId),
    eposta: user.eposta,
    adSoyad: user.ad_soyad ?? user.adSoyad,
    rol: user.rol || 'user',
  };
  return jwt.sign(payload, getJwtSecret(env), {
    expiresIn: env.JWT_EXPIRES_IN || '12h',
  });
}

function verifyToken(token, env = process.env) {
  const decoded = jwt.verify(token, getJwtSecret(env));
  return {
    kullaniciId: Number(decoded.sub),
    eposta: decoded.eposta,
    adSoyad: decoded.adSoyad,
    rol: decoded.rol || 'user',
  };
}

function validatePassword(rawPassword) {
  if (typeof rawPassword !== 'string') return null;
  if (rawPassword.length < 6 || rawPassword.length > 128) {
    return null;
  }
  return rawPassword;
}

module.exports = {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  validatePassword,
  getJwtSecret,
};
