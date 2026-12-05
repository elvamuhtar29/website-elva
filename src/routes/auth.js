const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const crypto = require('node:crypto');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');

const router = express.Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan masuk. Coba lagi dalam 15 menit.' }
});

router.post('/login', loginLimiter, asyncHandler(async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    return res.status(400).json({ error: 'Nama pengguna dan kata sandi wajib diisi.' });
  }

  const [rows] = await pool.execute(
    'SELECT id, name, username, password_hash, role FROM users WHERE username = ? AND is_active = TRUE LIMIT 1',
    [username.trim()]
  );
  const user = rows[0];
  const valid = user
    ? await bcrypt.compare(password, user.password_hash)
    : await bcrypt.compare(password, '$2a$12$C6UzMDM.H6dfI/f/IKcEe.5WfPkkW2BdA6zQxQZG7k1F3VY3QY2U2');
  if (!user || !valid) return res.status(401).json({ error: 'Nama pengguna atau kata sandi salah.' });

  await new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
  req.session.user = { id: user.id, name: user.name, username: user.username, role: user.role };
  req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  await new Promise((resolve, reject) => req.session.save((error) => error ? reject(error) : resolve()));
  res.json({ user: req.session.user, csrfToken: req.session.csrfToken });
}));

router.get('/me', requireAuth, (req, res) => res.json({ user: req.session.user }));

router.post('/logout', requireAuth, asyncHandler(async (req, res) => {
  await new Promise((resolve, reject) => req.session.destroy((error) => error ? reject(error) : resolve()));
  res.clearCookie('syakila.sid');
  res.json({ message: 'Anda telah keluar.' });
}));

module.exports = router;
