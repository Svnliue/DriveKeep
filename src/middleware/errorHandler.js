class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

function notFoundHandler(req, res) {
  res.status(404).json({ message: 'İstenen API uç noktası bulunamadı.' });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.statusCode).json({ message: err.message });
  }

  // Invalid JSON body from express.json()
  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ message: 'Geçersiz JSON istek gövdesi.' });
  }

  // Known PostgreSQL error codes mapped to safe user-facing responses
  if (err && typeof err.code === 'string') {
    if (err.code === 'P0002') {
      return res.status(404).json({ message: err.message || 'Kayıt bulunamadı.' });
    }
    if (err.code === 'P0001') {
      return res.status(409).json({ message: err.message || 'İş kuralı ihlali.' });
    }
    if (err.code === '23505') {
      return res.status(409).json({ message: 'Bu kayıt zaten mevcut.' });
    }
    if (err.code === '23503' || err.code === '22P02' || err.code === '23514') {
      return res.status(400).json({ message: 'Geçersiz veri veya referans.' });
    }
  }

  console.error('Sunucu hatası:', err);
  return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
}

module.exports = {
  HttpError,
  notFoundHandler,
  errorHandler,
};
