const { verifyToken } = require('../utils/auth');
const { HttpError } = require('./errorHandler');

function extractToken(req) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  if (req.query && typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

function createAuthMiddleware(env = process.env) {
  function authenticate(req, res, next) {
    const token = extractToken(req);
    if (!token) {
      return next(new HttpError(401, 'Bu işlem için giriş yapmanız gerekiyor.'));
    }
    try {
      req.user = verifyToken(token, env);
      return next();
    } catch {
      return next(new HttpError(401, 'Oturum geçersiz veya süresi dolmuş. Lütfen tekrar giriş yapın.'));
    }
  }

  function optionalAuth(req, res, next) {
    const token = extractToken(req);
    if (!token) {
      req.user = null;
      return next();
    }
    try {
      req.user = verifyToken(token, env);
    } catch {
      req.user = null;
    }
    return next();
  }

  function requireRole(...allowedRoles) {
    return (req, res, next) => {
      if (!req.user) {
        return next(new HttpError(401, 'Bu işlem için giriş yapmanız gerekiyor.'));
      }
      if (!allowedRoles.includes(req.user.rol)) {
        return next(new HttpError(403, 'Bu işlem için yetkiniz bulunmuyor.'));
      }
      return next();
    };
  }

  return {
    authenticate,
    optionalAuth,
    requireRole,
  };
}

module.exports = {
  createAuthMiddleware,
  extractToken,
};
