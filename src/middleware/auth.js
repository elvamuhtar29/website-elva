const crypto = require('node:crypto');
const { pool } = require('../db');

async function requireAuth(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
  }
  try {
    const [users] = await pool.execute(
      'SELECT name, role, is_active FROM users WHERE id = ? LIMIT 1',
      [req.session.user.id]
    );
    if (!users.length || !users[0].is_active) {
      await new Promise((resolve, reject) => req.session.destroy((error) => error ? reject(error) : resolve()));
      res.clearCookie('syakila.sid');
      return res.status(401).json({ error: 'Akun ini sudah tidak aktif. Silakan hubungi pemilik toko.' });
    }
    req.session.user.name = users[0].name;
    req.session.user.role = users[0].role;
    next();
  } catch (error) {
    next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session.user || !roles.includes(req.session.user.role)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin untuk tindakan ini.' });
    }
    next();
  };
}

function csrfProtection(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path === '/auth/login') {
    return next();
  }
  const token = req.get('x-csrf-token');
  const expected = req.session.csrfToken;
  if (!token || !expected || token.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
    return res.status(403).json({ error: 'Sesi keamanan kedaluwarsa. Muat ulang halaman dan coba lagi.' });
  }
  next();
}

module.exports = { requireAuth, requireRole, csrfProtection };
