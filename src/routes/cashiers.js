const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler, httpError, positiveInteger } = require('../utils/http');

const router = express.Router();
const ownerOnly = [requireAuth, requireRole('owner')];

function validateCashier(body, creating) {
  if (!body || typeof body.name !== 'string' || !body.name.trim() ||
      body.name.trim().length > 120 || typeof body.username !== 'string' ||
      !body.username.trim() || body.username.trim().length > 60) {
    throw httpError(400, 'Nama dan username wajib diisi (maksimal 120 dan 60 karakter).');
  }
  if (creating && typeof body.password !== 'string') {
    throw httpError(400, 'Password wajib diisi untuk akun baru.');
  }
  if (body.password !== undefined && body.password !== '') {
    if (typeof body.password !== 'string' || body.password.length < 10 ||
        Buffer.byteLength(body.password, 'utf8') > 72) {
      throw httpError(400, 'Password harus minimal 10 karakter dan maksimal 72 byte.');
    }
  }
}

router.get('/', ...ownerOnly, asyncHandler(async (req, res) => {
  const [cashiers] = await pool.execute(
    `SELECT id, name, username, created_at
     FROM users WHERE role = 'cashier' AND is_active = TRUE
     ORDER BY name, username`
  );
  res.json({ cashiers });
}));

router.post('/', ...ownerOnly, asyncHandler(async (req, res) => {
  validateCashier(req.body, true);
  const passwordHash = await bcrypt.hash(req.body.password, 12);
  try {
    const [result] = await pool.execute(
      `INSERT INTO users (name, username, password_hash, role)
       VALUES (?, ?, ?, 'cashier')`,
      [req.body.name.trim(), req.body.username.trim(), passwordHash]
    );
    res.status(201).json({ message: 'Akun kasir berhasil ditambahkan.', id: result.insertId });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') throw httpError(409, 'Username sudah digunakan.');
    throw error;
  }
}));

router.put('/:id', ...ownerOnly, asyncHandler(async (req, res) => {
  const id = positiveInteger(req.params.id, 'ID kasir');
  validateCashier(req.body, false);
  const values = [req.body.name.trim(), req.body.username.trim()];
  let query = 'UPDATE users SET name = ?, username = ?';
  if (req.body.password) {
    query += ', password_hash = ?';
    values.push(await bcrypt.hash(req.body.password, 12));
  }
  query += " WHERE id = ? AND role = 'cashier' AND is_active = TRUE";
  values.push(id);
  try {
    const [result] = await pool.execute(query, values);
    if (!result.affectedRows) throw httpError(404, 'Akun kasir tidak ditemukan atau sudah dihapus.');
    res.json({ message: 'Akun kasir berhasil diperbarui.' });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') throw httpError(409, 'Username sudah digunakan.');
    throw error;
  }
}));

router.delete('/:id', ...ownerOnly, asyncHandler(async (req, res) => {
  const id = positiveInteger(req.params.id, 'ID kasir');
  const [result] = await pool.execute(
    "UPDATE users SET is_active = FALSE WHERE id = ? AND role = 'cashier' AND is_active = TRUE",
    [id]
  );
  if (!result.affectedRows) throw httpError(404, 'Akun kasir tidak ditemukan atau sudah dihapus.');
  res.json({ message: 'Akun kasir berhasil dihapus. Riwayat transaksinya tetap tersimpan.' });
}));

module.exports = router;
