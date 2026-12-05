const express = require('express');
const { pool } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler, httpError, positiveInteger } = require('../utils/http');

const router = express.Router();

router.get('/low-stock', requireAuth, asyncHandler(async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT v.id AS variant_id, p.name AS product_name, v.sku, v.size, v.color, v.stock, v.min_stock
     FROM product_variants v JOIN products p ON p.id = v.product_id
     WHERE v.is_active = TRUE AND p.is_active = TRUE AND v.stock <= v.min_stock
     ORDER BY v.stock ASC, p.name ASC`
  );
  res.json({ items: rows });
}));

router.get('/movements', requireAuth, requireRole('admin', 'owner'), asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const [rows] = await pool.execute(
    `SELECT m.id, m.movement_type, m.quantity, m.stock_before, m.stock_after, m.note,
            m.created_at, p.name AS product_name, v.sku, v.size, v.color, u.name AS user_name
     FROM stock_movements m
     JOIN product_variants v ON v.id = m.variant_id
     JOIN products p ON p.id = v.product_id
     JOIN users u ON u.id = m.user_id
     ORDER BY m.created_at DESC, m.id DESC LIMIT ?`,
    [limit]
  );
  res.json({ movements: rows });
}));

router.post('/stock-in', requireAuth, requireRole('admin', 'owner'), asyncHandler(async (req, res) => {
  const variantId = positiveInteger(req.body.variantId, 'Variasi produk');
  const quantity = positiveInteger(req.body.quantity, 'Jumlah stok');
  if (quantity > 100000) throw httpError(400, 'Jumlah stok terlalu besar.');
  const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 255) : '';
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT v.stock FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE v.id = ? AND v.is_active = TRUE AND p.is_active = TRUE FOR UPDATE`,
      [variantId]
    );
    if (!rows.length) throw httpError(404, 'Variasi produk tidak ditemukan.');
    const before = rows[0].stock;
    const after = before + quantity;
    await connection.execute('UPDATE product_variants SET stock = ? WHERE id = ?', [after, variantId]);
    await connection.execute(
      `INSERT INTO stock_movements
       (variant_id, user_id, movement_type, quantity, stock_before, stock_after, note)
       VALUES (?, ?, 'IN', ?, ?, ?, ?)`,
      [variantId, req.session.user.id, quantity, before, after, note || 'Stok masuk']
    );
    await connection.commit();
    res.status(201).json({ message: 'Stok berhasil ditambahkan.', stock: after });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

module.exports = router;
